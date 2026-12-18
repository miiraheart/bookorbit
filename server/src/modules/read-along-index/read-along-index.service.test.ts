import { Logger } from '@nestjs/common';

import type { JobChangesService } from '../jobs/job-changes.service';
import type { ReadAlongIndexRunsRepository } from './read-along-index-runs.repository';
import { ReadAlongIndexService } from './read-along-index.service';
import { planReadAlongImport } from '../read-aloud-pairs/read-along-import';
import type { ReadAlongPairsStorage } from '../read-aloud-pairs/read-along-pairs.storage';

const AT = '2026-12-01T10:00:00.000Z';

type Run = { id: number; status: string; trigger: string; report: Record<string, unknown>; errorCode: string | null };

function legacy(pairs: Record<string, unknown>): string {
  return JSON.stringify({ version: 1, pairs, dismissed: { 1001: [2002] }, suggested: {} });
}

function setup(options: { raw?: string | null; imported?: boolean; books?: number[] } = {}) {
  const runs: Run[] = [];
  let imported = options.imported ?? false;
  const repo = {
    enqueue: vi.fn((trigger: string) => {
      const queued = runs.find((run) => run.status === 'queued');
      if (queued) return Promise.resolve({ run: queued, created: false });
      const run = { id: runs.length + 1, status: 'queued', trigger, report: {}, errorCode: null };
      runs.push(run);
      return Promise.resolve({ run, created: true });
    }),
    claim: vi.fn(() => {
      if (runs.some((run) => run.status === 'running')) return Promise.resolve(null);
      const next = runs.find((run) => run.status === 'queued');
      if (next) next.status = 'running';
      return Promise.resolve(next ?? null);
    }),
    finish: vi.fn((id: number, status: string, report: Record<string, unknown>, errorCode: string | null) => {
      const run = runs.find((item) => item.id === id)!;
      Object.assign(run, { status, report, errorCode });
      if (status === 'completed' && 'import' in report) imported = true;
      return Promise.resolve(true);
    }),
    failStale: vi.fn(() => Promise.resolve([] as Run[])),
    heartbeat: vi.fn(() => Promise.resolve()),
  };
  const writeImport = vi.fn((plan: { pairs: unknown[]; dismissals: unknown[]; suggestions: unknown[] }) =>
    Promise.resolve({ pairs: plan.pairs.length, dismissals: plan.dismissals.length, suggestions: plan.suggestions.length }),
  );
  const storage = {
    isImported: vi.fn(() => Promise.resolve(imported)),
    planImport: vi.fn(() =>
      Promise.resolve(planReadAlongImport(options.raw ?? null, { books: new Set(options.books ?? [1001, 1002, 2001, 2002]), users: new Set([7]) })),
    ),
    writeImport,
  };
  const notify = vi.fn();
  const service = new ReadAlongIndexService(
    repo as unknown as ReadAlongIndexRunsRepository,
    storage as unknown as ReadAlongPairsStorage,
    { notify } as unknown as JobChangesService,
  );
  return { service, runs, repo, storage, writeImport, notify };
}

const logs = { log: [] as string[], warn: [] as string[], error: [] as string[] };
beforeEach(() => {
  for (const level of ['log', 'warn', 'error'] as const) {
    logs[level] = [];
    vi.spyOn(Logger.prototype, level).mockImplementation((line: unknown) => void logs[level].push(String(line)));
  }
});

describe('ReadAlongIndexService', () => {
  it('queues a run at boot until the old pairs row is imported, and imports it once', async () => {
    const pair = { ebookBookId: 2001, ebookFileId: 3001, fileHash: 'h', pairedAt: AT, pairedBy: 7 };
    const { service, runs, writeImport, notify } = setup({ raw: legacy({ 1001: pair }) });

    await service.onApplicationBootstrap();
    await service.kick();

    expect(runs).toEqual([
      expect.objectContaining({
        trigger: 'boot',
        status: 'completed',
        errorCode: null,
        report: { import: expect.objectContaining({ written: { pairs: 1, dismissals: 1, suggestions: 0 } }) },
      }),
    ]);
    expect(writeImport).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith({ type: 'read-along-index', ownerId: null, state: true });

    await service.onApplicationBootstrap();
    expect(runs).toHaveLength(1);
  });

  it('fails the run and writes nothing when the counts do not add up', async () => {
    // An unreadable list of two ebooks is kept in the old row as one entry, so the two sides disagree.
    const raw = JSON.stringify({ version: 1, pairs: {}, dismissed: { abc: [2002, 2003] }, suggested: {} });
    const { service, runs, writeImport } = setup({ raw });
    await service.onApplicationBootstrap();
    await service.kick();
    expect(runs[0]).toMatchObject({ status: 'failed', errorCode: 'import-unbalanced' });
    expect(writeImport).not.toHaveBeenCalled();
    expect(logs.error.join('\n')).toMatch(/^\[read_along\.index\] \[fail\] runId=1 durationMs=\d+ errorClass=\w+ error="counts do not add up/m);
  });

  it('fails the run when the old row cannot be read, and leaves it as it is', async () => {
    const { service, runs, writeImport } = setup({ raw: '{broken' });
    await service.onApplicationBootstrap();
    await service.kick();
    expect(runs[0]).toMatchObject({ status: 'failed', errorCode: 'import-unreadable' });
    expect(writeImport).not.toHaveBeenCalled();
  });

  it('imports what names a gone audiobook too, for the pair prune to handle as it does today, and reports the counts as it goes', async () => {
    const gone = { ebookBookId: 2002, ebookFileId: 3002, fileHash: 'hash-gone', pairedAt: AT, pairedBy: 7, language: 'fr' };
    const { service, runs, repo, writeImport } = setup({ raw: legacy({ 1001: { ...gone, ebookBookId: 2001 }, 9999: gone }) });
    await service.onApplicationBootstrap();
    await service.kick();
    expect(runs[0]!.status).toBe('completed');
    expect(writeImport.mock.calls[0]![0].pairs).toHaveLength(2);
    expect(repo.heartbeat).toHaveBeenCalledWith(1, {
      import: { counts: expect.objectContaining({ pairs: { stored: 2, imported: 2, unreadable: 0 } }) },
    });
  });

  it('fails a run left running by the previous process as soon as the server starts', async () => {
    const { service, repo } = setup({ imported: true });
    const before = Date.now();
    await service.onApplicationBootstrap();
    expect(repo.failStale.mock.calls[0]![0].getTime()).toBeGreaterThanOrEqual(before);
  });

  it('says so when a run ends after a sweep already marked it failed', async () => {
    const { service, repo } = setup({ imported: true });
    repo.finish.mockResolvedValueOnce(false);
    await service.request('manual', 7);
    await service.kick();
    expect(logs.warn.join('\n')).toContain('index run finished after it was marked failed');
  });

  it('queues nothing at boot once the import is done, and a retry runs again without importing twice', async () => {
    const { service, runs, writeImport } = setup({ imported: true });
    await service.onApplicationBootstrap();
    expect(runs).toHaveLength(0);
    await service.request('manual', 7);
    await service.kick();
    expect(runs[0]).toMatchObject({ trigger: 'manual', status: 'completed', report: { import: { alreadyImported: true } } });
    expect(writeImport).not.toHaveBeenCalled();
  });

  it('marks a run whose heartbeat stopped as failed', async () => {
    const { service, repo, notify } = setup({ imported: true });
    repo.failStale.mockResolvedValueOnce([{ id: 4, status: 'failed', trigger: 'boot', report: {}, errorCode: 'interrupted' }]);
    await service.sweep();
    expect(logs.warn.join('\n')).toContain('[read_along.index] [fail] runId=4 errorClass=Interrupted');
    expect(notify).toHaveBeenCalled();
  });
});
