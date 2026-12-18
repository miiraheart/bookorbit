/**
 * The French word list import against a real Postgres: one row per distinct file, all or nothing, one
 * winner when two instances import at once, one run waiting and one running at a time, and a run the
 * server stopped mid-way swept to failed. The word list here is made up: Lexique rows never go in tests.
 */
import { mkdtemp, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { count, eq, sql } from 'drizzle-orm';

import * as schema from '../src/db/schema';
import { BookLevelsJobSource } from '../src/modules/book-levels/book-levels-job-source';
import { BookLevelsRepository } from '../src/modules/book-levels/book-levels.repository';
import { BookLevelsService } from '../src/modules/book-levels/book-levels.service';
import { LexiconBuilder } from '../src/modules/book-levels/lexicon-file';
import {
  closeAuthorizationMatrixE2EContext,
  createAuthorizationMatrixE2EContext,
  createUserAndLogin,
  type AuthorizationMatrixE2EContext,
} from './e2e/authorization-matrix/authorization-matrix-harness';

const HEADER = 'ortho\tphon\tlemme\tcgram\tgenre\tnombre\tfreqlemfilms2\tfreqlemlivres\tfreqfilms2\tfreqlivres';
const row = (form: string, lemma: string, freq: number) => [form, 'x', lemma, 'NOM', '', '', '0', String(freq), '0', '0'].join('\t');
const FIRST = [HEADER, row('Chat', 'chat', 40), row('chats', 'chat', 2), row('tie-b', 'tie-b', 0.07), row('tie-a', 'tie-a', 0.07)].join('\n');

describe('French word list import (e2e)', { timeout: 90_000 }, () => {
  let ctx!: AuthorizationMatrixE2EContext;
  let levels!: BookLevelsService;
  let repo!: BookLevelsRepository;
  let jobs!: BookLevelsJobSource;
  let lexiconPath = '';
  let userId = 0;
  const previousPath = process.env.LEXICON_PATH;

  beforeAll(async () => {
    lexiconPath = join(await mkdtemp(join(tmpdir(), 'word-list-')), 'Lexique383.tsv');
    process.env.LEXICON_PATH = lexiconPath;
    ctx = await createAuthorizationMatrixE2EContext();
    levels = ctx.app.get(BookLevelsService);
    repo = ctx.app.get(BookLevelsRepository);
    jobs = ctx.app.get(BookLevelsJobSource);
    userId = (await createUserAndLogin(ctx)).userId;
  });

  afterAll(async () => {
    await closeAuthorizationMatrixE2EContext(ctx);
    if (previousPath === undefined) delete process.env.LEXICON_PATH;
    else process.env.LEXICON_PATH = previousPath;
  });

  const lexiconRows = async () => (await ctx.db.select({ n: count() }).from(schema.lexicons))[0]!.n;

  it('waits on the owner when there is no file and no word list, and shows that run under Needs you', async () => {
    const run = await levels.request('manual', userId);
    await levels.drain();
    const [stored] = await repo.findByIds([run.id]);
    expect(stored).toMatchObject({ status: 'needs-you', errorCode: 'lexicon-missing' });

    const page = await jobs.list({ view: 'needs-you', owner: null, cutoffAt: new Date(0), after: null, typeIndex: 13, limit: 10 });
    expect(page.map((item) => [item.nativeId, item.item.reason])).toEqual([[String(run.id), 'lexicon-missing']]);
  });

  it('imports the file once asked again, ranks in the file order on ties, and keeps one row per file', async () => {
    await writeFile(lexiconPath, FIRST);
    const run = await levels.request('manual', userId);
    await levels.drain();

    const [stored] = await repo.findByIds([run.id]);
    expect(stored).toMatchObject({ status: 'completed', lexiconImported: true });
    const lemmas = await ctx.db
      .select({ lemma: schema.lexiconLemmas.lemma, rank: schema.lexiconLemmas.rank })
      .from(schema.lexiconLemmas)
      .where(eq(schema.lexiconLemmas.lexiconId, stored!.lexiconId!))
      .orderBy(schema.lexiconLemmas.rank);
    expect(lemmas).toEqual([
      { lemma: 'chat', rank: 1 },
      { lemma: 'tie-b', rank: 2 },
      { lemma: 'tie-a', rank: 3 },
    ]);

    const again = await levels.request('manual', userId);
    await levels.drain();
    expect((await repo.findByIds([again.id]))[0]).toMatchObject({ status: 'completed', lexiconImported: false, lexiconId: stored!.lexiconId });
    expect(await lexiconRows()).toBe(1);

    await writeFile(lexiconPath, `${FIRST}\n${row('chien', 'chien', 30)}`);
    await levels.request('manual', userId);
    await levels.drain();
    expect(await lexiconRows()).toBe(2);
  });

  it('stores all of a word list or nothing, and one copy when two instances import it at once', async () => {
    const broken = new LexiconBuilder();
    for (const line of [HEADER, row('un', 'un', 1), row('deux', 'deux', 2)]) broken.add(line);
    const built = broken.result();
    built.lemmas.set('deux', { freq: 2, rank: 2 });
    built.lemmas.set('un', { freq: 1, rank: 2 });
    await expect(repo.saveLexicon({ language: 'fr', name: 'Broken', sha256: 'b'.repeat(64) }, built)).rejects.toThrow();
    expect(await repo.lexiconBySha('b'.repeat(64))).toBeNull();
    const [orphans] = await ctx.db
      .execute<{ n: number }>(
        sql`select count(*)::int as n from lexicon_forms f where not exists (select 1 from lexicons l where l.id = f.lexicon_id)`,
      )
      .then((result) => result.rows);
    expect(orphans!.n).toBe(0);

    const good = new LexiconBuilder();
    for (const line of [HEADER, row('trois', 'trois', 3)]) good.add(line);
    const list = good.result();
    const both = await Promise.all([
      repo.saveLexicon({ language: 'fr', name: 'Same', sha256: 'c'.repeat(64) }, list),
      repo.saveLexicon({ language: 'fr', name: 'Same', sha256: 'c'.repeat(64) }, list),
    ]);
    expect(both.map((saved) => saved.imported).sort()).toEqual([false, true]);
    expect(both[0]!.lexicon.id).toBe(both[1]!.lexicon.id);
  });

  it('keeps one run waiting and one running, whatever asks at once', async () => {
    const asked = await Promise.all([repo.queue('manual', userId), repo.queue('manual', userId), repo.queue('retry', null)]);
    expect(new Set(asked.map((run) => run.id)).size).toBe(1);

    const claims = await Promise.all([repo.claim(), repo.claim()]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    const running = claims.find(Boolean)!;

    await repo.queue('manual', userId);
    expect(await repo.claim()).toBeNull();

    await ctx.db
      .update(schema.bookLevelRuns)
      .set({ heartbeatAt: new Date(Date.now() - 11 * 60_000) })
      .where(eq(schema.bookLevelRuns.id, running.id));
    const swept = await repo.sweep(new Date(Date.now() - 10 * 60_000));
    expect(swept.map((run) => [run.id, run.status, run.errorCode])).toEqual([[running.id, 'failed', 'interrupted']]);

    const failed = await jobs.list({ view: 'failed', owner: null, cutoffAt: new Date(0), after: null, typeIndex: 13, limit: 10 });
    expect(failed.map((item) => item.nativeId)).toContain(String(running.id));
    await levels.drain();
  });

  it('lets the waiting run wait on the owner when the running one finds no file, and finishes once the file is back', async () => {
    await unlink(lexiconPath);
    await ctx.db.delete(schema.lexicons);

    const running = (await repo.queue('manual', userId)).id;
    expect((await repo.claim())?.id).toBe(running);
    const waiting = (await repo.queue('manual', userId)).id;
    expect(waiting).not.toBe(running);

    expect(await repo.needsYou(running, 'lexicon-missing')).toMatchObject({ id: running, status: 'cancelled', errorCode: 'superseded' });
    await levels.drain();
    expect((await repo.findByIds([waiting]))[0]).toMatchObject({ status: 'needs-you', errorCode: 'lexicon-missing' });

    await writeFile(lexiconPath, FIRST);
    await levels.request('retry', userId);
    await levels.drain();
    const ends = await repo.findByIds([running, waiting]);
    expect(ends.map((run) => [run.id, run.status]).sort()).toEqual([
      [running, 'cancelled'],
      [waiting, 'completed'],
    ]);
  });
});
