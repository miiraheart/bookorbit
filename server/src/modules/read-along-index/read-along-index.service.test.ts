import { Logger } from '@nestjs/common';

import type { JobChangesService } from '../jobs/job-changes.service';
import type { ReadAlongIndexRunsRepository } from './read-along-index-runs.repository';
import { ReadAlongIndexService } from './read-along-index.service';
import { planReadAlongImport } from '../read-aloud-pairs/read-along-import';
import type { ReadAlongPairsStorage } from '../read-aloud-pairs/read-along-pairs.storage';
import type { ReadAloudPairsRepository } from '../read-aloud-pairs/read-aloud-pairs.repository';
import type { ReadAlongPairCheckCounts, ReadAlongPairCheckService } from '../read-aloud-pairs/read-along-pair-check.service';

const COUNTS: ReadAlongPairCheckCounts = {
  checked: 3,
  refreshed: 1,
  proposed: 1,
  proposalsKept: 0,
  proposalsCleared: 0,
  lost: 1,
  changedMeanwhile: 0,
};

const AT = '2026-12-01T10:00:00.000Z';

type Run = { id: number; status: string; trigger: string; report: Record<string, unknown>; errorCode: string | null };

function legacy(pairs: Record<string, unknown>): string {
  return JSON.stringify({ version: 1, pairs, dismissed: { 1001: [2002] }, suggested: {} });
}

function setup(options: { raw?: string | null; imported?: boolean; books?: number[]; fingerprint?: string } = {}) {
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
    heartbeat: vi.fn<(id: number, report: Record<string, unknown>) => Promise<void>>(() => Promise.resolve()),
    lastCompletedReport: vi.fn(() => Promise.resolve([...runs].reverse().find((run) => run.status === 'completed')?.report ?? null)),
  };
  const fingerprint = { value: options.fingerprint ?? 'fp-1' };
  const pairs = { pairCheckFingerprint: vi.fn(() => Promise.resolve(fingerprint.value)) };
  const pairCheck = {
    run: vi.fn(async (_runId: number, progress: (counts: ReadAlongPairCheckCounts) => Promise<void>) => {
      await progress({ ...COUNTS, checked: 1 });
      return COUNTS;
    }),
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
    pairs as unknown as ReadAloudPairsRepository,
    pairCheck as unknown as ReadAlongPairCheckService,
  );
  return { service, runs, repo, storage, writeImport, notify, pairCheck, fingerprint };
}

const logs = { log: [] as string[], warn: [] as string[], error: [] as string[] };
beforeEach(() => {
  for (const level of ['log', 'warn', 'error'] as const) {
    logs[level] = [];
    vi.spyOn(Logger.prototype, level).mockImplementation((line: unknown) => void logs[level].push(String(line)));
  }
});

describe('ReadAlongIndexService', () => {
  it('queues a run at boot until the old pairs row is imported, imports it once, then checks the pairs in the next run', async () => {
    const pair = { ebookBookId: 2001, ebookFileId: 3001, fileHash: 'h', pairedAt: AT, pairedBy: 7 };
    const { service, runs, writeImport, notify, pairCheck } = setup({ raw: legacy({ 1001: pair }) });

    await service.onApplicationBootstrap();
    await service.kick();

    expect(runs).toEqual([
      expect.objectContaining({
        trigger: 'boot',
        status: 'completed',
        errorCode: null,
        report: { phase: 'import', import: expect.objectContaining({ written: { pairs: 1, dismissals: 1, suggestions: 0 } }) },
      }),
      expect.objectContaining({
        trigger: 'boot',
        status: 'completed',
        report: { phase: 'pairs', import: { alreadyImported: true }, pairs: COUNTS, fingerprint: 'fp-1' },
      }),
    ]);
    expect(writeImport).toHaveBeenCalledTimes(1);
    expect(pairCheck.run).toHaveBeenCalledTimes(1);
    expect(pairCheck.run.mock.calls[0]![0]).toBe(2);
    expect(notify).toHaveBeenCalledWith({ type: 'read-along-index', ownerId: null, state: true });

    await service.onApplicationBootstrap();
    expect(runs).toHaveLength(2);
  });

  it('shows the pair check as its own phase with its counts while it runs, and logs it', async () => {
    const { service, repo } = setup({ imported: true });
    await service.request('manual', 7);
    await service.kick();
    const reports = repo.heartbeat.mock.calls.map(([, report]) => report);
    expect(reports[0]).toMatchObject({ phase: 'pairs' });
    expect(reports[1]).toMatchObject({ phase: 'pairs', pairs: { checked: 1 } });
    const lines = logs.log.join('\n');
    expect(lines).toContain('[read_along.pair_check] [start] runId=1');
    expect(lines).toMatch(
      /\[read_along\.pair_check\] \[end\] runId=1 durationMs=\d+ checked=3 refreshed=1 proposed=1 proposalsKept=0 proposalsCleared=0 lost=1 changedMeanwhile=0/,
    );
  });

  it('fails the run with its own reason when the pair check fails, and moves nothing', async () => {
    const { service, runs, pairCheck } = setup({ imported: true });
    pairCheck.run.mockRejectedValueOnce(new Error('lock timeout'));
    await service.request('manual', 7);
    await service.kick();
    expect(runs[0]).toMatchObject({ status: 'failed', errorCode: 'pairs-check' });
    expect(logs.error.join('\n')).toMatch(/^\[read_along\.pair_check\] \[fail\] runId=1 durationMs=\d+ errorClass=Error error="lock timeout"/m);
  });

  it('queues a scheduled run only when the pairs or proposals changed since the last completed run', async () => {
    const { service, runs, fingerprint } = setup({ imported: true });
    await service.schedule();
    await service.kick();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ trigger: 'schedule', status: 'completed', report: { fingerprint: 'fp-1' } });

    await service.schedule();
    await service.onApplicationBootstrap();
    expect(runs).toHaveLength(1);

    fingerprint.value = 'fp-2';
    await service.schedule();
    await service.kick();
    expect(runs).toHaveLength(2);
    expect(runs[1]).toMatchObject({ trigger: 'schedule', status: 'completed', report: { fingerprint: 'fp-2' } });
  });

  it('schedules nothing before the old row is imported', async () => {
    const { service, runs } = setup();
    await service.schedule();
    expect(runs).toHaveLength(0);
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

  it('queues a boot run once the import is done only when the pairs changed, and a retry runs again without importing twice', async () => {
    const { service, runs, writeImport } = setup({ imported: true });
    await service.request('manual', 7);
    await service.kick();
    expect(runs[0]).toMatchObject({ trigger: 'manual', status: 'completed', report: { import: { alreadyImported: true } } });
    await service.onApplicationBootstrap();
    expect(runs).toHaveLength(1);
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
