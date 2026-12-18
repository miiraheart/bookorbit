import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import type { BookLevelRun, Lexicon } from '../../db/schema';
import type { JobChangesService } from '../jobs/job-changes.service';
import type { BookLevelMeasuring } from './book-level-measuring';
import type { BookLevelsRepository, RunEnding } from './book-levels.repository';
import { BookLevelsService } from './book-levels.service';
import type { BuiltLexicon } from './lexicon-file';

const HEADER = 'ortho\tphon\tlemme\tcgram\tgenre\tnombre\tfreqlemfilms2\tfreqlemlivres\tfreqfilms2\tfreqlivres';
const row = (form: string, lemma: string, freq: number) => [form, 'x', lemma, 'NOM', '', '', '0', String(freq), '0', '0'].join('\t');

/** Runs and word lists kept in memory, moved the way the repository's guarded updates move them. */
function memoryRepo() {
  const runs: BookLevelRun[] = [];
  const lists: Lexicon[] = [];
  const saved: BuiltLexicon[] = [];
  const base = {
    phase: null,
    requestedByUserId: null,
    retryOfRunId: null,
    lexiconId: null,
    lexiconImported: null,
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
    queue: vi.fn((trigger: BookLevelRun['trigger']) => {
      const waiting = runs.find((run) => run.status === 'queued' || run.status === 'needs-you');
      if (waiting) return Promise.resolve(Object.assign(waiting, { status: 'queued' as const }));
      const run = { id: runs.length + 1, trigger, status: 'queued' as const, ...base, ...times };
      runs.push(run);
      return Promise.resolve(run);
    }),
    claim: vi.fn(() => {
      if (runs.some((run) => run.status === 'running')) return Promise.resolve(null);
      const run = runs.find((candidate) => candidate.status === 'queued');
      return Promise.resolve(run ? Object.assign(run, { status: 'running' as const, phase: 'lexicon' as const }) : null);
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
              lexiconImported: ending.lexiconImported ?? null,
            })
          : null,
      );
    }),
    needsYou: vi.fn((id: number, errorCode: string) => {
      const run = runs.find((candidate) => candidate.id === id && candidate.status === 'running');
      return Promise.resolve(run ? Object.assign(run, { status: 'needs-you' as const, errorCode }) : null);
    }),
    sweep: vi.fn(() => Promise.resolve([])),
    latestLexicon: vi.fn(() => Promise.resolve(lists.at(-1) ?? null)),
    lexiconBySha: vi.fn((sha: string) => Promise.resolve(lists.find((list) => list.sha256 === sha) ?? null)),
    saveLexicon: vi.fn((meta: { language: string; name: string; sha256: string }, built: BuiltLexicon) => {
      const lexicon = { id: lists.length + 1, ...meta, formCount: built.forms.size, lemmaCount: built.lemmas.size, importedAt: new Date() };
      lists.push(lexicon);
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

describe('BookLevelsService', () => {
  it('imports a word list it has not seen, once, and tells the Jobs page of every move', async () => {
    const { service, runs, saved, changes, measuring } = await setup([HEADER, row('maison', 'maison', 12), row('maisons', 'maison', 3)].join('\n'));

    await service.request('manual', 7);
    await service.drain();

    expect(runs[0]).toMatchObject({ status: 'completed', lexiconId: 1, lexiconImported: true, errorCode: null });
    expect(measuring.run).toHaveBeenCalledWith(1, 1, expect.any(Function));
    expect(saved[0]!.forms.get('maisons')).toBe('maison');
    expect(changes.notify).toHaveBeenCalledWith({ type: 'book-levels', ownerId: null, state: true });

    await service.request('manual', 7);
    await service.drain();
    expect(runs[1]).toMatchObject({ status: 'completed', lexiconId: 1, lexiconImported: false });
    expect(saved).toHaveLength(1);
  });

  it('waits on the owner when there is no file and no word list, and runs again when asked', async () => {
    const { service, runs, lexiconPath } = await setup(null);

    await service.request('manual', 7);
    await service.drain();
    expect(runs[0]).toMatchObject({ status: 'needs-you', errorCode: 'lexicon-missing' });

    await writeFile(lexiconPath, [HEADER, row('chat', 'chat', 50)].join('\n'));
    await service.request('retry', 7);
    await service.drain();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: 'completed', lexiconImported: true });
  });

  it('goes on with the word list already imported when the file is away', async () => {
    const { service, runs, lists } = await setup(null);
    lists.push({ id: 4, language: 'fr', name: 'Lexique 3.83', sha256: 'a'.repeat(64), formCount: 1, lemmaCount: 1, importedAt: new Date() });

    await service.request('manual', null);
    await service.drain();

    expect(runs[0]).toMatchObject({ status: 'completed', lexiconId: 4, lexiconImported: false });
  });

  it('fails a file with no usable row, with a reason the page can word', async () => {
    const { service, runs, saved } = await setup([HEADER, 'not\ta\tword\tlist'].join('\n'));

    await service.request('manual', 7);
    await service.drain();

    expect(runs[0]).toMatchObject({ status: 'failed', errorCode: 'lexicon-invalid' });
    expect(saved).toHaveLength(0);
  });

  it('fails a run whose database write throws, as internal, and starts the next one', async () => {
    const { service, runs, repo } = await setup([HEADER, row('chien', 'chien', 9)].join('\n'));
    repo.saveLexicon.mockRejectedValueOnce(new Error('connection lost'));

    await service.request('manual', 7);
    await service.drain();
    expect(runs[0]).toMatchObject({ status: 'failed', errorCode: 'internal' });

    await service.request('retry', 7);
    await service.drain();
    expect(runs[1]).toMatchObject({ status: 'completed', lexiconImported: true });
  });

  it('ends a run cancelled when the measuring stopped on a cancel', async () => {
    const { service, runs, measuring } = await setup([HEADER, row('loup', 'loup', 9)].join('\n'));
    measuring.run.mockResolvedValueOnce({ processed: 3, measured: 2, skipped: 1, failed: 0, cancelled: true });

    await service.request('manual', 7);
    await service.drain();

    expect(runs[0]).toMatchObject({ status: 'cancelled', lexiconId: 1 });
  });
});
