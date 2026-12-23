/**
 * The French word list import and the measure queue against a real Postgres: one list for French, replaced
 * all or nothing by a new file, one winner when two instances import at once, a measure that never reads
 * the file, one run of each kind waiting and one running at a time, and a run the server stopped mid-way
 * swept to failed. The word list here is made up: Lexique rows never go in tests.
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
    // The e2e database is shared by every spec: start from no runs and no word list.
    await ctx.db.delete(schema.bookLevelRuns);
    await ctx.db.delete(schema.lexicons);
  });

  afterAll(async () => {
    await closeAuthorizationMatrixE2EContext(ctx);
    if (previousPath === undefined) delete process.env.LEXICON_PATH;
    else process.env.LEXICON_PATH = previousPath;
  });

  const lexiconRows = async () => (await ctx.db.select({ n: count() }).from(schema.lexicons))[0]!.n;

  async function run(kind: 'import' | 'measure') {
    const asked = await levels.request(kind, 'manual', userId);
    await levels.drain();
    return (await repo.findByIds([asked.id]))[0]!;
  }

  it('lets a measure with no list wait on the owner under Needs you, and fails an import with no file', async () => {
    const measure = await run('measure');
    expect(measure).toMatchObject({ kind: 'measure', status: 'needs-you', errorCode: 'lexicon-not-imported' });
    const page = await jobs.list({ view: 'needs-you', owner: null, cutoffAt: new Date(0), after: null, typeIndex: 13, limit: 10 });
    expect(page.map((item) => [item.nativeId, item.item.kind, item.item.reason])).toEqual([[String(measure.id), 'measure', 'lexicon-not-imported']]);

    expect(await run('import')).toMatchObject({ kind: 'import', status: 'failed', errorCode: 'lexicon-missing' });
    expect((await repo.findByIds([measure.id]))[0]).toMatchObject({ status: 'needs-you' });
  });

  it('imports the file, ranks ties in the file order, counts the rows, and starts the measure that waited', async () => {
    await writeFile(lexiconPath, FIRST);
    const imported = await run('import');
    expect(imported).toMatchObject({ status: 'completed', formsImported: 4, lemmasImported: 3 });
    const forms = await ctx.db.select({ n: count() }).from(schema.lexiconForms).where(eq(schema.lexiconForms.lexiconId, imported.lexiconId!));
    expect(forms[0]!.n).toBe(imported.formsImported);
    const lemmas = await ctx.db
      .select({ lemma: schema.lexiconLemmas.lemma, rank: schema.lexiconLemmas.rank })
      .from(schema.lexiconLemmas)
      .where(eq(schema.lexiconLemmas.lexiconId, imported.lexiconId!))
      .orderBy(schema.lexiconLemmas.rank);
    expect(lemmas).toEqual([
      { lemma: 'chat', rank: 1 },
      { lemma: 'tie-b', rank: 2 },
      { lemma: 'tie-a', rank: 3 },
    ]);
    const measures = await ctx.db.select().from(schema.bookLevelRuns).where(eq(schema.bookLevelRuns.kind, 'measure'));
    expect(measures.map((row) => [row.status, row.lexiconId])).toEqual([['completed', imported.lexiconId]]);

    const again = await run('import');
    expect(again).toMatchObject({ status: 'completed', formsImported: 0, lemmasImported: 0, lexiconId: imported.lexiconId });
    expect(await lexiconRows()).toBe(1);
  });

  it('measures with the stored list only: a changed or missing file changes nothing until it is imported', async () => {
    const [before] = await ctx.db.select().from(schema.lexicons);
    await writeFile(lexiconPath, `${FIRST}\n${row('chien', 'chien', 30)}`);
    expect(await run('measure')).toMatchObject({ status: 'completed', lexiconId: before!.id });
    await unlink(lexiconPath);
    expect(await run('measure')).toMatchObject({ status: 'completed', lexiconId: before!.id });
    expect(await ctx.db.select().from(schema.lexicons)).toEqual([before]);

    await writeFile(lexiconPath, `${FIRST}\n${row('chien', 'chien', 30)}`);
    const replaced = await run('import');
    expect(replaced).toMatchObject({ status: 'completed', formsImported: 5 });
    const lists = await ctx.db.select().from(schema.lexicons);
    expect(lists.map((list) => [list.language, list.id])).toEqual([['fr', replaced.lexiconId]]);
    expect(replaced.lexiconId).not.toBe(before!.id);
    const orphans = await ctx.db.select({ n: count() }).from(schema.lexiconForms).where(eq(schema.lexiconForms.lexiconId, before!.id));
    expect(orphans[0]!.n).toBe(0);
  });

  it('refuses a file that is not Lexique and keeps the stored list', async () => {
    const [before] = await ctx.db.select().from(schema.lexicons);
    await writeFile(lexiconPath, ['word\tcount', 'chat\t3'].join('\n'));
    expect(await run('import')).toMatchObject({ status: 'failed', errorCode: 'lexicon-invalid' });
    expect(await ctx.db.select().from(schema.lexicons)).toEqual([before]);
  });

  it('stores all of a word list or nothing, and one copy when two instances import it at once', async () => {
    const [before] = await ctx.db.select().from(schema.lexicons);
    const broken = new LexiconBuilder();
    for (const line of [HEADER, row('un', 'un', 1), row('deux', 'deux', 2)]) broken.add(line);
    const built = broken.result();
    built.lemmas.set('deux', { freq: 2, rank: 2 });
    built.lemmas.set('un', { freq: 1, rank: 2 });
    await expect(repo.saveLexicon({ language: 'fr', name: 'Broken', sha256: 'b'.repeat(64) }, built)).rejects.toThrow();
    expect(await repo.currentLexicon('fr')).toEqual(before);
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
    expect(await lexiconRows()).toBe(1);
  });

  it('keeps one run of each kind waiting and one running, imports first, whatever asks at once', async () => {
    const asked = await Promise.all([
      repo.queue('measure', 'manual', userId),
      repo.queue('measure', 'manual', userId),
      repo.queue('import', 'manual', userId),
      repo.queue('import', 'retry', null),
    ]);
    expect(new Set(asked.map((one) => one.id)).size).toBe(2);
    const importId = asked[2]!.id;
    expect(asked[3]!.id).toBe(importId);

    const queue = await jobs.list({ view: 'queue', owner: null, cutoffAt: new Date(0), after: null, typeIndex: 13, limit: 10 });
    expect(queue.map((item) => item.item.kind)).toEqual(['import', 'measure']);

    const claims = await Promise.all([repo.claim(), repo.claim()]);
    expect(claims.filter(Boolean).map((one) => one!.id)).toEqual([importId]);
    expect(await repo.claim()).toBeNull();

    await expect(ctx.db.insert(schema.bookLevelRuns).values({ kind: 'measure', trigger: 'manual', status: 'needs-you' })).rejects.toThrow();

    await ctx.db
      .update(schema.bookLevelRuns)
      .set({ heartbeatAt: new Date(Date.now() - 11 * 60_000) })
      .where(eq(schema.bookLevelRuns.id, importId));
    const swept = await repo.sweep(new Date(Date.now() - 10 * 60_000));
    expect(swept.map((one) => [one.id, one.status, one.errorCode])).toEqual([[importId, 'failed', 'interrupted']]);

    const failed = await jobs.list({ view: 'failed', owner: null, cutoffAt: new Date(0), after: null, typeIndex: 13, limit: 10 });
    expect(failed.map((item) => item.nativeId)).toContain(String(importId));
    await levels.drain();
  });

  it('supersedes a run that must wait only when one of its own kind is queued', async () => {
    await levels.drain();
    await ctx.db.delete(schema.bookLevelRuns);
    const measure = await repo.queue('measure', 'manual', userId);
    expect((await repo.claim())?.id).toBe(measure.id);
    const importRun = await repo.queue('import', 'manual', userId);
    expect(await repo.needsYou(measure.id, 'measure', 'lexicon-not-imported')).toMatchObject({ status: 'needs-you' });

    await ctx.db.delete(schema.bookLevelRuns).where(eq(schema.bookLevelRuns.id, importRun.id));
    await ctx.db.update(schema.bookLevelRuns).set({ status: 'running' }).where(eq(schema.bookLevelRuns.id, measure.id));
    const next = await repo.queue('measure', 'manual', userId);
    expect(next.id).not.toBe(measure.id);
    expect(await repo.needsYou(measure.id, 'measure', 'lexicon-not-imported')).toMatchObject({ status: 'cancelled', errorCode: 'superseded' });
    await ctx.db.delete(schema.bookLevelRuns);
  });

  it('ends a measure that was asked to stop before it had to wait, instead of keeping the cancel for later', async () => {
    const measure = await repo.queue('measure', 'manual', userId);
    expect((await repo.claim())?.id).toBe(measure.id);
    await repo.requestCancel(measure.id);
    expect(await repo.needsYou(measure.id, 'measure', 'lexicon-not-imported')).toMatchObject({ status: 'cancelled', errorCode: null });
  });

  it('lets an import run while a measure waits on the owner, and hands that measure the new list', async () => {
    await ctx.db.delete(schema.lexicons);
    const waiting = await run('measure');
    expect(waiting).toMatchObject({ status: 'needs-you', errorCode: 'lexicon-not-imported' });

    await writeFile(lexiconPath, FIRST);
    const imported = await run('import');
    expect(imported).toMatchObject({ status: 'completed', formsImported: 4 });
    expect((await repo.findByIds([waiting.id]))[0]).toMatchObject({ status: 'completed', lexiconId: imported.lexiconId });
  });
});
