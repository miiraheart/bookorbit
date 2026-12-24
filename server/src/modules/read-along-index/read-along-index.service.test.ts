import { Logger } from '@nestjs/common';

import type { JobChangesService } from '../jobs/job-changes.service';
import { planReadAlongImport } from '../read-aloud-pairs/read-along-import';
import { ReadAlongImportShortfallError, UnreadablePairsStoreError, type ReadAlongPairsStorage } from '../read-aloud-pairs/read-along-pairs.storage';
import type { ReadAlongIndexRunsRepository } from './read-along-index-runs.repository';
import { ReadAlongIndexService } from './read-along-index.service';

const AT = '2026-12-01T10:00:00.000Z';
const IMPORT_FAILURES = ['import-unreadable', 'import-shortfall', 'import-write'];

type Run = { id: number; status: string; trigger: string; report: Record<string, unknown>; errorCode: string | null };

function legacy(pairs: Record<string, unknown>): string {
  return JSON.stringify({ version: 1, pairs, dismissed: { 1001: [2002] }, suggested: {} });
}

function setup(options: { raw?: string | null; imported?: boolean; digest?: string } = {}) {
  const runs: Run[] = [];
  let imported = options.imported ?? false;
  const digest = { value: options.digest ?? 'row-1' };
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
      Object.assign(run, { status, report: structuredClone(report), errorCode });
      if (status === 'completed' && 'import' in report) imported = true;
      return Promise.resolve(true);
    }),
    failStale: vi.fn(() => Promise.resolve([] as Run[])),
    heartbeat: vi.fn<(id: number, report: Record<string, unknown>) => Promise<void>>(() => Promise.resolve()),
    latestImportFailure: vi.fn(() => {
      const last = runs.at(-1);
      return Promise.resolve(last && last.status === 'failed' && IMPORT_FAILURES.includes(last.errorCode ?? '') ? last : null);
    }),
  };
  const writeImport = vi.fn((now: Date) => {
    const plan = planReadAlongImport(options.raw ?? null, { users: new Set([7]) }, now);
    return Promise.resolve({ plan, written: plan.counts });
  });
  const storage = {
    isImported: vi.fn(() => Promise.resolve(imported)),
    legacyDigest: vi.fn(() => Promise.resolve(digest.value)),
    writeImport,
  };
  const notify = vi.fn();
  const service = new ReadAlongIndexService(
    repo as unknown as ReadAlongIndexRunsRepository,
    storage as unknown as ReadAlongPairsStorage,
    { notify } as unknown as JobChangesService,
  );
  return { service, runs, repo, storage, writeImport, notify, digest };
}

const logs = { log: [] as string[], warn: [] as string[], error: [] as string[] };
beforeEach(() => {
  for (const level of ['log', 'warn', 'error'] as const) {
    logs[level] = [];
    vi.spyOn(Logger.prototype, level).mockImplementation((line: unknown) => void logs[level].push(String(line)));
  }
});

describe('ReadAlongIndexService', () => {
  it('queues a run at boot until the old pairs row is imported, imports it once, and records what it moved', async () => {
    const pair = { ebookBookId: 2001, ebookFileId: 3001, fileHash: 'h', pairedAt: AT, pairedBy: 7 };
    const { service, runs, writeImport, notify } = setup({ raw: legacy({ 1001: pair, 1002: { ...pair, pairedAt: 'someday' } }) });

    await service.onApplicationBootstrap();
    await service.kick();

    expect(runs).toEqual([
      expect.objectContaining({
        trigger: 'boot',
        status: 'completed',
        errorCode: null,
        report: {
          import: expect.objectContaining({
            rowDigest: 'row-1',
            counts: { pairs: 2, dismissals: 1, suggestions: 0 },
            written: { pairs: 2, dismissals: 1, suggestions: 0 },
            pairedAtReplaced: ['1002'],
          }),
        },
      }),
    ]);
    expect(writeImport).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith({ type: 'read-along-index', ownerId: null, state: true });

    await service.onApplicationBootstrap();
    expect(runs).toHaveLength(1);
  });

  it.each([
    ['import-shortfall', new ReadAlongImportShortfallError('planned 45, in the tables 44')],
    ['import-unreadable', new UnreadablePairsStoreError('read_aloud_pairs_v1 is not valid JSON')],
    ['import-write', new Error('value "3000000000" is out of range for type integer')],
  ])('fails the run as %s, with the row it failed on, when the import does not complete', async (code, error) => {
    const { service, runs, writeImport } = setup({ raw: legacy({}) });
    writeImport.mockRejectedValueOnce(error);
    await service.onApplicationBootstrap();
    await service.kick();
    expect(runs[0]).toMatchObject({ status: 'failed', errorCode: code, report: { import: { rowDigest: 'row-1' } } });
    expect(logs.error.join('\n')).toMatch(/^\[read_along\.index\] \[fail\] runId=1 durationMs=\d+ errorClass=\w+ error=/m);
  });

  it('does not repeat an import that failed on the same old row at every boot: it waits for a retry', async () => {
    const { service, runs, writeImport } = setup({ raw: legacy({}) });
    writeImport.mockRejectedValueOnce(new ReadAlongImportShortfallError('short'));
    await service.onApplicationBootstrap();
    await service.kick();
    await service.onApplicationBootstrap();
    await service.kick();
    expect(runs).toHaveLength(1);
    expect(logs.warn.join('\n')).toContain('waits for a retry from the Jobs page');

    await service.request('manual', 7);
    await service.kick();
    expect(runs[1]).toMatchObject({ trigger: 'manual', status: 'completed' });
  });

  it('tries again at the next boot after a write error, which may have been the database for a moment', async () => {
    const { service, runs, writeImport } = setup({ raw: legacy({}) });
    writeImport.mockRejectedValueOnce(new Error('connection terminated'));
    await service.onApplicationBootstrap();
    await service.kick();
    await service.onApplicationBootstrap();
    await service.kick();
    expect(runs.map((run) => [run.status, run.errorCode])).toEqual([
      ['failed', 'import-write'],
      ['completed', null],
    ]);
  });

  it('queues a new run at boot once the old row changed after a failed import', async () => {
    const { service, runs, writeImport, digest } = setup({ raw: legacy({}) });
    writeImport.mockRejectedValueOnce(new ReadAlongImportShortfallError('short'));
    await service.onApplicationBootstrap();
    await service.kick();
    digest.value = 'row-2';
    await service.onApplicationBootstrap();
    await service.kick();
    expect(runs).toHaveLength(2);
    expect(runs[1]).toMatchObject({ trigger: 'boot', status: 'completed' });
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
