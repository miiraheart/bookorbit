import { mkdtemp, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { BookLevelRun, BookLevelRunKind, Lexicon } from '../../db/schema';
import type { JobChangesService } from '../jobs/job-changes.service';
import type { BookLevelMeasuring } from './book-level-measuring';
import type { BookLevelsRepository, RunEnding } from './book-levels.repository';
import { BookLevelsService, LEXICON_READ_DEADLINE_MS } from './book-levels.service';
import { readLexiconFile, type BuiltLexicon } from './lexicon-file';

vi.mock('./lexicon-file', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./lexicon-file')>();
  return { ...actual, readLexiconFile: vi.fn(actual.readLexiconFile) };
});

const HEADER = 'ortho\tphon\tlemme\tcgram\tgenre\tnombre\tfreqlemfilms2\tfreqlemlivres\tfreqfilms2\tfreqlivres';
const row = (form: string, lemma: string, freq: number) => [form, 'x', lemma, 'NOM', '', '', '0', String(freq), '0', '0'].join('\t');

/** Runs and the one word list kept in memory, moved the way the repository's guarded updates move them. */
function memoryRepo() {
  const runs: BookLevelRun[] = [];
  const lists: Lexicon[] = [];
  const saved: BuiltLexicon[] = [];
  const base = {
    phase: null,
    requestedByUserId: null,
    retryOfRunId: null,
    lexiconId: null,
    formsImported: null,
    lemmasImported: null,
    errorCode: null,
    totalBooks: 0,
    processedBooks: 0,
    measuredBooks: 0,
    skippedBooks: 0,
    failedBooks: 0,
    cancelRequestedAt: null,
  };
  const times = { createdAt: new Date(), startedAt: null, heartbeatAt: null, finishedAt: null, dismissedAt: null };
  const repo = {
    queue: vi.fn((kind: BookLevelRunKind, trigger: BookLevelRun['trigger']) => {
      const waiting = runs.find((run) => run.kind === kind && (run.status === 'queued' || run.status === 'needs-you'));
      if (waiting) return Promise.resolve(Object.assign(waiting, { status: 'queued' as const }));
      const run = { id: runs.length + 1, kind, trigger, status: 'queued' as const, ...base, ...times };
      runs.push(run);
      return Promise.resolve(run);
    }),
    claim: vi.fn(() => {
      if (runs.some((run) => run.status === 'running')) return Promise.resolve(null);
      const queued = runs.filter((candidate) => candidate.status === 'queued');
      const run = queued.find((candidate) => candidate.kind === 'import') ?? queued[0];
      const phase = run?.kind === 'import' ? ('lexicon' as const) : ('measuring' as const);
      return Promise.resolve(run ? Object.assign(run, { status: 'running' as const, phase }) : null);
    }),
    heartbeat: vi.fn(() => Promise.resolve()),
    finish: vi.fn((id: number, status: 'completed' | 'failed' | 'cancelled', ending: RunEnding = {}) => {
      const run = runs.find((candidate) => candidate.id === id && candidate.status === 'running');
      return Promise.resolve(
        run
          ? Object.assign(run, {
              status,
              errorCode: ending.errorCode ?? null,
              lexiconId: ending.lexiconId ?? null,
              formsImported: ending.formsImported ?? null,
              lemmasImported: ending.lemmasImported ?? null,
            })
          : null,
      );
    }),
    needsYou: vi.fn((id: number, _kind: BookLevelRunKind, errorCode: string) => {
      const run = runs.find((candidate) => candidate.id === id && candidate.status === 'running');
      return Promise.resolve(run ? Object.assign(run, { status: 'needs-you' as const, errorCode }) : null);
    }),
    finishImport: vi.fn((id: number, ending: RunEnding) => {
      const run = runs.find((candidate) => candidate.id === id && candidate.kind === 'import' && candidate.status === 'running');
      if (!run) return Promise.resolve({ run: null, requeued: null });
      Object.assign(run, {
        status: 'completed' as const,
        errorCode: null,
        lexiconId: ending.lexiconId ?? null,
        formsImported: ending.formsImported ?? null,
        lemmasImported: ending.lemmasImported ?? null,
      });
      const waiting = runs.find(
        (candidate) => candidate.kind === 'measure' && candidate.status === 'needs-you' && candidate.errorCode === 'lexicon-not-imported',
      );
      return Promise.resolve({ run, requeued: waiting ? Object.assign(waiting, { status: 'queued' as const, errorCode: null }) : null });
    }),
    sweep: vi.fn(() => Promise.resolve([])),
    currentLexicon: vi.fn(() => Promise.resolve(lists.at(-1) ?? null)),
    saveLexicon: vi.fn((meta: { language: string; name: string; sha256: string }, built: BuiltLexicon) => {
      const current = lists.at(-1);
      if (current?.sha256 === meta.sha256) return Promise.resolve({ lexicon: current, imported: false });
      const lexicon = { id: lists.length + 1, ...meta, formCount: built.forms.size, lemmaCount: built.lemmas.size, importedAt: new Date() };
      lists.splice(0, lists.length, lexicon);
      saved.push(built);
      return Promise.resolve({ lexicon, imported: true });
    }),
  };
  return { repo, runs, lists, saved };
}

async function setup(fileText: string | null) {
  const dir = await mkdtemp(join(tmpdir(), 'book-levels-'));
  const lexiconPath = join(dir, 'Lexique383.tsv');
  if (fileText !== null) await writeFile(lexiconPath, fileText);
  const memory = memoryRepo();
  const changes = { notify: vi.fn() };
  const measuring = { run: vi.fn(() => Promise.resolve({ processed: 0, measured: 0, skipped: 0, failed: 0, cancelled: false })) };
  const service = new BookLevelsService(
    memory.repo as unknown as BookLevelsRepository,
    changes as unknown as JobChangesService,
    measuring as unknown as BookLevelMeasuring,
    { lexiconPath },
  );
  return { ...memory, service, changes, measuring, lexiconPath };
}

const FILE = [HEADER, row('maison', 'maison', 12), row('maisons', 'maison', 3)].join('\n');

afterEach(() => {
  vi.useRealTimers();
});

describe('BookLevelsService', () => {
  it('imports a new file, counts the rows stored, and never measures in an import', async () => {
    const { service, runs, saved, changes, measuring } = await setup(FILE);

    await service.request('import', 'manual', 7);
    await service.drain();

    expect(runs[0]).toMatchObject({ kind: 'import', status: 'completed', lexiconId: 1, formsImported: 2, lemmasImported: 1, errorCode: null });
    expect(saved[0]!.forms.get('maisons')).toBe('maison');
    expect(measuring.run).not.toHaveBeenCalled();
    expect(changes.notify).toHaveBeenCalledWith({ type: 'book-levels', ownerId: null, state: true });

    await service.request('import', 'manual', 7);
    await service.drain();
    expect(runs[1]).toMatchObject({ status: 'completed', lexiconId: 1, formsImported: 0, lemmasImported: 0 });
    expect(saved).toHaveLength(1);
  });

  it('fails an import with no file and leaves the imported list as it is', async () => {
    const { service, runs, lists, lexiconPath } = await setup(FILE);
    await service.request('import', 'manual', 7);
    await service.drain();
    await unlink(lexiconPath);

    await service.request('import', 'manual', 7);
    await service.drain();

    expect(runs[1]).toMatchObject({ kind: 'import', status: 'failed', errorCode: 'lexicon-missing' });
    expect(lists.map((list) => list.id)).toEqual([1]);
  });

  it('fails a file that is not Lexique, and one with no usable row, without storing anything', async () => {
    const other = await setup(['word\tcount', 'chat\t3'].join('\n'));
    await other.service.request('import', 'manual', 7);
    await other.service.drain();
    expect(other.runs[0]).toMatchObject({ status: 'failed', errorCode: 'lexicon-invalid' });

    const empty = await setup([HEADER, 'not\ta\tword\tlist'].join('\n'));
    await empty.service.request('import', 'manual', 7);
    await empty.service.drain();
    expect(empty.runs[0]).toMatchObject({ status: 'failed', errorCode: 'lexicon-invalid' });
    expect([...other.saved, ...empty.saved]).toHaveLength(0);
  });

  it('fails an import whose read never ends, and goes on with the next run', async () => {
    const { service, runs, lists } = await setup(FILE);
    lists.push({ id: 3, language: 'fr', name: 'Lexique 3.83', sha256: 'a'.repeat(64), formCount: 1, lemmaCount: 1, importedAt: new Date() });
    vi.mocked(readLexiconFile).mockReturnValueOnce(new Promise(() => undefined));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });

    await service.request('import', 'manual', 7);
    await service.request('measure', 'manual', 7);
    const drained = service.drain();
    // The file is stat'ed for real under the deadline: wait for the read to start, then let the deadline pass.
    for (let turn = 0; turn < 100 && vi.mocked(readLexiconFile).mock.calls.length === 0; turn++) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    await vi.advanceTimersByTimeAsync(LEXICON_READ_DEADLINE_MS + 1);
    await drained;

    expect(runs[0]).toMatchObject({ kind: 'import', status: 'failed', errorCode: 'lexicon-unreadable' });
    expect(runs[1]).toMatchObject({ kind: 'measure', status: 'completed', lexiconId: 3 });
    const signal = (vi.mocked(readLexiconFile).mock.calls[0] as unknown[])[1] as AbortSignal;
    expect(signal.aborted).toBe(true);

    // The stalled read never settled: a retry fails at once instead of starting a second one.
    const calls = vi.mocked(readLexiconFile).mock.calls.length;
    await service.request('import', 'retry', 7);
    await service.drain();
    expect(runs[2]).toMatchObject({ kind: 'import', status: 'failed', errorCode: 'lexicon-unreadable' });
    expect(vi.mocked(readLexiconFile).mock.calls.length).toBe(calls);
  });

  it('measures with the imported list only: no file, or a changed one, changes nothing', async () => {
    const { service, runs, lists, measuring, lexiconPath } = await setup(FILE);
    await service.request('import', 'manual', 7);
    await service.drain();

    await writeFile(lexiconPath, [HEADER, row('chien', 'chien', 30)].join('\n'));
    await service.request('measure', 'manual', 7);
    await service.drain();
    await unlink(lexiconPath);
    await service.request('measure', 'manual', 7);
    await service.drain();

    expect(runs.slice(1).map((run) => [run.kind, run.status, run.lexiconId])).toEqual([
      ['measure', 'completed', 1],
      ['measure', 'completed', 1],
    ]);
    expect(measuring.run.mock.calls.map((call) => (call as unknown[])[1])).toEqual([1, 1]);
    expect(lists).toHaveLength(1);
  });

  it('lets a measure with no list wait on the owner, and starts it once a list is imported', async () => {
    const { service, runs, measuring } = await setup(FILE);

    await service.request('measure', 'manual', 7);
    await service.drain();
    expect(runs[0]).toMatchObject({ kind: 'measure', status: 'needs-you', errorCode: 'lexicon-not-imported' });

    await service.request('import', 'manual', 7);
    await service.drain();
    expect(runs[1]).toMatchObject({ kind: 'import', status: 'completed' });
    expect(runs[0]).toMatchObject({ status: 'completed', lexiconId: 1 });
    expect(measuring.run).toHaveBeenCalledTimes(1);
  });

  it('ends a measure cancelled between books as cancelled', async () => {
    const { service, runs, lists, measuring } = await setup(null);
    lists.push({ id: 2, language: 'fr', name: 'Lexique 3.83', sha256: 'b'.repeat(64), formCount: 1, lemmaCount: 1, importedAt: new Date() });
    measuring.run.mockResolvedValueOnce({ processed: 1, measured: 1, skipped: 0, failed: 0, cancelled: true });

    await service.request('measure', 'manual', 7);
    await service.drain();
    expect(runs[0]).toMatchObject({ status: 'cancelled', lexiconId: 2 });
  });

  it('fails a run whose database write throws, as internal, and starts the next one', async () => {
    const { service, runs, repo } = await setup([HEADER, row('chien', 'chien', 9)].join('\n'));
    repo.saveLexicon.mockRejectedValueOnce(new Error('connection lost'));

    await service.request('import', 'manual', 7);
    await service.drain();
    expect(runs[0]).toMatchObject({ status: 'failed', errorCode: 'internal' });

    await service.request('import', 'retry', 7);
    await service.drain();
    expect(runs[1]).toMatchObject({ status: 'completed', formsImported: 1 });
  });
});
