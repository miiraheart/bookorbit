import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNotNull, isNull, lt, lte, or, sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { JobView } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import {
  bookLevelMeasures,
  bookLevelRuns,
  lexiconForms,
  lexiconLemmas,
  lexicons,
  users,
  type BookLevelRun,
  type BookLevelRunKind,
  type BookLevelRunTrigger,
  type Lexicon,
} from '../../db/schema';
import { afterPosition, keysetOrder, microseconds, type JobKey, type JobPosition, type KeysetColumns } from '../jobs/job-keyset';
import type { BuiltLexicon } from './lexicon-file';

type Db = NodePgDatabase<typeof schema>;

/** Serializes queueing and claiming runs across server instances. */
const RUN_LOCK = 'book_level_runs';
/** Serializes replacing a language's word list across server instances. */
const LEXICON_LOCK = 'lexicons';
/** Waiting imports go before waiting measures: in the claim and on the Jobs page alike. */
const IMPORTS_FIRST = sql<number>`case when ${bookLevelRuns.kind} = 'import' then 0 else 1 end`;
/** Rows per insert: three or four values each, well under Postgres' 65535 bind parameters. */
const BATCH = 5000;

export type BookLevelRunPageRow = BookLevelRun & { requesterName: string | null; key: JobKey };

export interface BookLevelRunPageQuery {
  view: JobView;
  cutoffAt: Date;
  after: JobPosition | null;
  typeIndex: number;
  limit: number;
}

/** A book's file to measure: the one the measurer reads for the book, by format, and what it is now. */
// A type, not an interface: `db.execute` row types need an index signature, which only a type alias gives.
export type MeasureCandidate = {
  bookFileId: number;
  bookId: number;
  absolutePath: string;
  fileSize: number | null;
  fileMtime: Date | null;
  /** From the file's stored text, else the book's metadata; lowercased, null when neither says. */
  language: string | null;
};

export interface RunCounts {
  processed: number;
  measured: number;
  skipped: number;
  failed: number;
}

/** Books the measurer reads: their preferred file (EPUB, KEPUB, AZW3, then MOBI), present in a library. */
function preferredFiles(afterBookId: number): SQL {
  return sql`
    select distinct on (f.book_id) f.id, f.book_id, f.absolute_path, f.size_bytes, f.mtime
    from book_files f
    join books b on b.id = f.book_id and b.status = 'present'
    where f.role = 'content' and lower(f.format) in ('epub', 'kepub', 'azw3', 'mobi') and f.book_id > ${afterBookId}
    order by f.book_id, case lower(f.format) when 'epub' then 0 when 'kepub' then 1 when 'azw3' then 2 else 3 end, f.id`;
}

/** Those whose last measure no longer holds: none yet, or the file, its language, the measurer or the word list changed. */
function stale(afterBookId: number, version: number, lexiconId: number): SQL {
  return sql`
    select p.id as "bookFileId", p.book_id as "bookId", p.absolute_path as "absolutePath", p.size_bytes::float8 as "fileSize", p.mtime as "fileMtime",
      lower(coalesce(nullif(t.language, 'und'), nullif(m.language, ''))) as "language"
    from (${preferredFiles(afterBookId)}) p
    left join book_file_texts t on t.file_id = p.id
    left join book_metadata m on m.book_id = p.book_id
    left join book_level_measures lm on lm.book_file_id = p.id
    where lm.book_file_id is null
      or lm.file_size is distinct from p.size_bytes
      or lm.file_mtime is distinct from p.mtime
      or lm.language is distinct from lower(coalesce(nullif(t.language, 'und'), nullif(m.language, '')))
      or lm.measurer_version <> ${version}
      or lm.lexicon_id is distinct from ${lexiconId}`;
}

export interface RunEnding {
  errorCode?: string | null;
  lexiconId?: number | null;
  formsImported?: number | null;
  lemmasImported?: number | null;
}

@Injectable()
export class BookLevelsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** A word list as the measurer reads it, read in one pass (about 170 thousand rows for Lexique). */
  async loadLexicon(lexiconId: number): Promise<{ forms: Map<string, string>; lemmas: Map<string, { rank: number }> }> {
    const forms = new Map<string, string>();
    for (const row of await this.db
      .select({ form: lexiconForms.form, lemma: lexiconForms.lemma })
      .from(lexiconForms)
      .where(eq(lexiconForms.lexiconId, lexiconId)))
      forms.set(row.form, row.lemma);
    const lemmas = new Map<string, { rank: number }>();
    for (const row of await this.db
      .select({ lemma: lexiconLemmas.lemma, rank: lexiconLemmas.rank })
      .from(lexiconLemmas)
      .where(eq(lexiconLemmas.lexiconId, lexiconId)))
      lemmas.set(row.lemma, { rank: row.rank });
    return { forms, lemmas };
  }

  async countStale(version: number, lexiconId: number): Promise<number> {
    const result = await this.db.execute<{ n: number }>(sql`select count(*)::int as n from (${stale(0, version, lexiconId)}) s`);
    return result.rows[0]?.n ?? 0;
  }

  /** The next books to measure after `afterBookId`, in book order, at most `limit`. */
  async nextStale(afterBookId: number, version: number, lexiconId: number, limit: number): Promise<MeasureCandidate[]> {
    const result = await this.db.execute<MeasureCandidate>(sql`${stale(afterBookId, version, lexiconId)} order by p.book_id limit ${limit}`);
    return result.rows.map((row) => ({ ...row, fileMtime: row.fileMtime === null ? null : new Date(row.fileMtime) }));
  }

  async saveMeasure(row: typeof bookLevelMeasures.$inferInsert): Promise<void> {
    await this.db
      .insert(bookLevelMeasures)
      .values(row)
      .onConflictDoUpdate({ target: bookLevelMeasures.bookFileId, set: { ...row, measuredAt: new Date() } });
  }

  async startMeasuring(id: number, totalBooks: number): Promise<void> {
    await this.db
      .update(bookLevelRuns)
      .set({ phase: 'measuring', totalBooks, heartbeatAt: new Date() })
      .where(and(eq(bookLevelRuns.id, id), eq(bookLevelRuns.status, 'running')));
  }

  /** Writes the counts and the heartbeat; true when a cancel was asked meanwhile. */
  async progress(id: number, counts: RunCounts): Promise<boolean> {
    const [row] = await this.db
      .update(bookLevelRuns)
      .set({
        processedBooks: counts.processed,
        measuredBooks: counts.measured,
        skippedBooks: counts.skipped,
        failedBooks: counts.failed,
        heartbeatAt: new Date(),
      })
      .where(and(eq(bookLevelRuns.id, id), eq(bookLevelRuns.status, 'running')))
      .returning({ cancelRequestedAt: bookLevelRuns.cancelRequestedAt });
    return !row || row.cancelRequestedAt !== null;
  }

  async requestCancel(id: number): Promise<BookLevelRun | null> {
    const [row] = await this.db
      .update(bookLevelRuns)
      .set({ cancelRequestedAt: new Date() })
      .where(
        and(
          eq(bookLevelRuns.id, id),
          eq(bookLevelRuns.kind, 'measure'),
          eq(bookLevelRuns.status, 'running'),
          isNull(bookLevelRuns.cancelRequestedAt),
        ),
      )
      .returning();
    return row ?? null;
  }

  /** The language's one word list, the one every measure reads. */
  async currentLexicon(language: string): Promise<Lexicon | null> {
    const [row] = await this.db.select().from(lexicons).where(eq(lexicons.language, language));
    return row ?? null;
  }

  /**
   * Stores a word list in place of the language's current one, in one transaction: all of it, or nothing, and
   * the old list stays until the new one is complete. A file that is the current list already (stored by an
   * earlier run, or by another instance at the same moment) is not stored again: `imported` is false.
   * Measures made with the old list keep their numbers, lose its id, and so count as stale.
   */
  async saveLexicon(meta: { language: string; name: string; sha256: string }, built: BuiltLexicon): Promise<{ lexicon: Lexicon; imported: boolean }> {
    return await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${LEXICON_LOCK}))`);
      const [current] = await tx.select().from(lexicons).where(eq(lexicons.language, meta.language));
      if (current?.sha256 === meta.sha256) return { lexicon: current, imported: false };
      if (current) await tx.delete(lexicons).where(eq(lexicons.id, current.id));
      const [created] = await tx
        .insert(lexicons)
        .values({ ...meta, formCount: built.forms.size, lemmaCount: built.lemmas.size })
        .returning();
      if (!created) throw new Error('word list row not stored');
      const forms = [...built.forms].map(([form, lemma]) => ({ lexiconId: created.id, form, lemma }));
      for (let start = 0; start < forms.length; start += BATCH) await tx.insert(lexiconForms).values(forms.slice(start, start + BATCH));
      const lemmas = [...built.lemmas].map(([lemma, { freq, rank }]) => ({ lexiconId: created.id, lemma, freq, rank }));
      for (let start = 0; start < lemmas.length; start += BATCH) await tx.insert(lexiconLemmas).values(lemmas.slice(start, start + BATCH));
      return { lexicon: created, imported: true };
    });
  }

  /**
   * Asks for a run of one kind. A run of that kind already waiting is the answer; one of that kind waiting
   * on the owner is queued again rather than doubled. The other kind is never touched.
   */
  async queue(
    kind: BookLevelRunKind,
    trigger: BookLevelRunTrigger,
    requestedByUserId: number | null,
    retryOfRunId: number | null = null,
  ): Promise<BookLevelRun> {
    return await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${RUN_LOCK}))`);
      const [queued] = await tx
        .select()
        .from(bookLevelRuns)
        .where(and(eq(bookLevelRuns.kind, kind), eq(bookLevelRuns.status, 'queued')));
      if (queued) return queued;
      const [waiting] = await tx
        .update(bookLevelRuns)
        .set({ status: 'queued', errorCode: null, requestedByUserId, startedAt: null, heartbeatAt: null })
        .where(and(eq(bookLevelRuns.kind, kind), eq(bookLevelRuns.status, 'needs-you')))
        .returning();
      if (waiting) return waiting;
      const [created] = await tx.insert(bookLevelRuns).values({ kind, trigger, status: 'queued', requestedByUserId, retryOfRunId }).returning();
      return created!;
    });
  }

  /**
   * Moves one waiting run to running, unless one already runs (here or on another instance). An import goes
   * first, so a measure asked for meanwhile measures with the list just imported.
   */
  async claim(): Promise<BookLevelRun | null> {
    return await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${RUN_LOCK}))`);
      const [active] = await tx.select({ id: bookLevelRuns.id }).from(bookLevelRuns).where(eq(bookLevelRuns.status, 'running'));
      if (active) return null;
      const [next] = await tx
        .select({ id: bookLevelRuns.id, kind: bookLevelRuns.kind })
        .from(bookLevelRuns)
        .where(eq(bookLevelRuns.status, 'queued'))
        .orderBy(IMPORTS_FIRST, bookLevelRuns.createdAt, bookLevelRuns.id)
        .limit(1);
      if (!next) return null;
      const now = new Date();
      const [claimed] = await tx
        .update(bookLevelRuns)
        .set({
          status: 'running',
          phase: next.kind === 'import' ? 'lexicon' : 'measuring',
          startedAt: now,
          heartbeatAt: now,
          cancelRequestedAt: null,
        })
        .where(and(eq(bookLevelRuns.id, next.id), eq(bookLevelRuns.status, 'queued')))
        .returning();
      return claimed ?? null;
    });
  }

  /**
   * Ends a running import as completed and, in the same step under the run lock, queues again a measure that
   * waited for a list: the owner asked for it, and what it waited on is there now. No moment shows the
   * import done and the measure still waiting, and no request for a measure can slip in between.
   */
  async finishImport(id: number, ending: RunEnding): Promise<{ run: BookLevelRun | null; requeued: BookLevelRun | null }> {
    return await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${RUN_LOCK}))`);
      const [run] = await tx
        .update(bookLevelRuns)
        .set({
          status: 'completed',
          finishedAt: new Date(),
          errorCode: null,
          lexiconId: ending.lexiconId ?? null,
          formsImported: ending.formsImported ?? null,
          lemmasImported: ending.lemmasImported ?? null,
        })
        .where(and(eq(bookLevelRuns.id, id), eq(bookLevelRuns.kind, 'import'), eq(bookLevelRuns.status, 'running')))
        .returning();
      if (!run) return { run: null, requeued: null };
      const [requeued] = await tx
        .update(bookLevelRuns)
        .set({ status: 'queued', errorCode: null, startedAt: null, heartbeatAt: null })
        .where(and(eq(bookLevelRuns.kind, 'measure'), eq(bookLevelRuns.status, 'needs-you'), eq(bookLevelRuns.errorCode, 'lexicon-not-imported')))
        .returning();
      return { run, requeued: requeued ?? null };
    });
  }

  async heartbeat(id: number): Promise<void> {
    await this.db
      .update(bookLevelRuns)
      .set({ heartbeatAt: new Date() })
      .where(and(eq(bookLevelRuns.id, id), eq(bookLevelRuns.status, 'running')));
  }

  /** Ends a running run; one already ended (cancelled or swept meanwhile) keeps its ending. */
  async finish(id: number, status: 'completed' | 'failed' | 'cancelled', ending: RunEnding = {}): Promise<BookLevelRun | null> {
    const [row] = await this.db
      .update(bookLevelRuns)
      .set({
        status,
        finishedAt: new Date(),
        errorCode: ending.errorCode ?? null,
        lexiconId: ending.lexiconId ?? null,
        formsImported: ending.formsImported ?? null,
        lemmasImported: ending.lemmasImported ?? null,
      })
      .where(and(eq(bookLevelRuns.id, id), eq(bookLevelRuns.status, 'running')))
      .returning();
    return row ?? null;
  }

  /**
   * A running run that cannot go on without the owner waits, and asking again queues it. When another run of
   * its kind is already queued, that one does the waiting instead: this run ends (`superseded`), so a waiting
   * run and a queued one of the same kind never stand side by side.
   */
  async needsYou(id: number, kind: BookLevelRunKind, errorCode: string): Promise<BookLevelRun | null> {
    return await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${RUN_LOCK}))`);
      const [queued] = await tx
        .select({ id: bookLevelRuns.id })
        .from(bookLevelRuns)
        .where(and(eq(bookLevelRuns.kind, kind), eq(bookLevelRuns.status, 'queued')));
      const [self] = await tx.select({ cancelRequestedAt: bookLevelRuns.cancelRequestedAt }).from(bookLevelRuns).where(eq(bookLevelRuns.id, id));
      // A cancel asked while it ran is honoured here, rather than left on a run that would stop at its next start.
      const ending = self?.cancelRequestedAt
        ? { status: 'cancelled' as const, finishedAt: new Date() }
        : queued
          ? { status: 'cancelled' as const, errorCode: 'superseded', finishedAt: new Date() }
          : { status: 'needs-you' as const, errorCode, heartbeatAt: new Date() };
      const [row] = await tx
        .update(bookLevelRuns)
        .set(ending)
        .where(and(eq(bookLevelRuns.id, id), eq(bookLevelRuns.status, 'running')))
        .returning();
      return row ?? null;
    });
  }

  /** A run that has not started, or waits on the owner; a running one is asked to stop through `requestCancel`. */
  async cancel(id: number): Promise<BookLevelRun | null> {
    const [row] = await this.db
      .update(bookLevelRuns)
      .set({ status: 'cancelled', finishedAt: new Date() })
      .where(and(eq(bookLevelRuns.id, id), inArray(bookLevelRuns.status, ['queued', 'needs-you'])))
      .returning();
    return row ?? null;
  }

  async dismiss(id: number): Promise<BookLevelRun | null> {
    const [row] = await this.db
      .update(bookLevelRuns)
      .set({ dismissedAt: new Date() })
      .where(and(eq(bookLevelRuns.id, id), eq(bookLevelRuns.status, 'failed'), isNull(bookLevelRuns.dismissedAt)))
      .returning();
    return row ?? null;
  }

  /** A running run whose heartbeat stopped (the server went down mid-run) failed; it never reads as completed. */
  async sweep(staleBefore: Date): Promise<BookLevelRun[]> {
    return await this.db
      .update(bookLevelRuns)
      .set({ status: 'failed', errorCode: 'interrupted', finishedAt: new Date() })
      .where(and(eq(bookLevelRuns.status, 'running'), lt(bookLevelRuns.heartbeatAt, staleBefore)))
      .returning();
  }

  async findByIds(ids: number[]): Promise<BookLevelRun[]> {
    if (ids.length === 0) return [];
    return await this.db.select().from(bookLevelRuns).where(inArray(bookLevelRuns.id, ids));
  }

  async latestRun(kind: BookLevelRunKind): Promise<BookLevelRun | null> {
    const [row] = await this.db
      .select()
      .from(bookLevelRuns)
      .where(eq(bookLevelRuns.kind, kind))
      .orderBy(desc(bookLevelRuns.createdAt), desc(bookLevelRuns.id))
      .limit(1);
    return row ?? null;
  }

  async countForJobs(cutoffAt: Date): Promise<{ running: number; queued: number; needsYou: number; failed: number }> {
    const [row] = await this.db
      .select({
        running: sql<number>`count(*) filter (where ${bookLevelRuns.status} = 'running')`.mapWith(Number),
        queued: sql<number>`count(*) filter (where ${bookLevelRuns.status} = 'queued')`.mapWith(Number),
        needsYou: sql<number>`count(*) filter (where ${bookLevelRuns.status} = 'needs-you')`.mapWith(Number),
        failed: sql<number>`count(*) filter (where ${this.failedShown(cutoffAt)})`.mapWith(Number),
      })
      .from(bookLevelRuns)
      .where(inArray(bookLevelRuns.status, ['running', 'queued', 'needs-you', 'failed']));
    return { running: row?.running ?? 0, queued: row?.queued ?? 0, needsYou: row?.needsYou ?? 0, failed: row?.failed ?? 0 };
  }

  async pageForJobs(query: BookLevelRunPageQuery): Promise<BookLevelRunPageRow[]> {
    return query.view === 'queue' ? await this.queuePage(query) : await this.settledPage(query);
  }

  /**
   * The running run, then the waiting ones, in the bands every type shares (0 running, 1 queued); among the
   * waiting, an import before a measure, the order they are claimed in.
   */
  private async queuePage(query: BookLevelRunPageQuery): Promise<BookLevelRunPageRow[]> {
    const group = sql<number>`case when ${bookLevelRuns.status} = 'running' then 0 else 1 end`;
    // Running rows rank 0 and waiting ones from 1, as in every source, so the merged Queue keeps its order.
    const rank = sql<number>`case when ${bookLevelRuns.status} = 'running' then 0 when ${bookLevelRuns.kind} = 'import' then 1 else 2 end`;
    const at = sql`case when ${bookLevelRuns.status} = 'running' then coalesce(${bookLevelRuns.startedAt}, ${bookLevelRuns.createdAt}) else ${bookLevelRuns.createdAt} end`;
    const columns: KeysetColumns = {
      // A cast, not a bare 0: ORDER BY reads a bare integer as a column position.
      prefix: [
        { kind: 'number', expr: group },
        { kind: 'number', expr: rank },
      ],
      suffix: [{ kind: 'time', expr: at }],
      id: { kind: 'number', expr: sql`${bookLevelRuns.id}` },
    };
    const rows = await this.db
      .select({
        run: bookLevelRuns,
        requesterName: users.name,
        group: sql<number>`${group}`.mapWith(Number),
        rank: sql<number>`${rank}`.mapWith(Number),
        at: microseconds(at),
      })
      .from(bookLevelRuns)
      .leftJoin(users, eq(users.id, bookLevelRuns.requestedByUserId))
      .where(
        and(
          inArray(bookLevelRuns.status, ['running', 'queued']),
          query.after ? afterPosition(columns, 'queue', query.after, query.typeIndex) : undefined,
        ),
      )
      .orderBy(...keysetOrder(columns, 'queue'))
      .limit(query.limit);
    return rows.map(({ run, requesterName, group: band, rank: order, at: since }) => ({
      ...run,
      requesterName,
      key: { prefix: [band, order], suffix: [since], id: run.id },
    }));
  }

  /** Needs you by when the run stopped to wait, Failed and History by when it ended, newest first. */
  private async settledPage(query: BookLevelRunPageQuery): Promise<BookLevelRunPageRow[]> {
    const at =
      query.view === 'needs-you' ? sql`coalesce(${bookLevelRuns.heartbeatAt}, ${bookLevelRuns.createdAt})` : sql`${bookLevelRuns.finishedAt}`;
    const columns: KeysetColumns = { prefix: [{ kind: 'time', expr: at }], suffix: [], id: { kind: 'number', expr: sql`${bookLevelRuns.id}` } };
    const shown =
      query.view === 'needs-you'
        ? eq(bookLevelRuns.status, 'needs-you')
        : and(isNotNull(bookLevelRuns.finishedAt), query.view === 'failed' ? this.failedShown(query.cutoffAt) : this.historyShown(query.cutoffAt));
    const rows = await this.db
      .select({ run: bookLevelRuns, requesterName: users.name, at: microseconds(at) })
      .from(bookLevelRuns)
      .leftJoin(users, eq(users.id, bookLevelRuns.requestedByUserId))
      .where(and(shown, query.after ? afterPosition(columns, query.view, query.after, query.typeIndex) : undefined))
      .orderBy(...keysetOrder(columns, query.view))
      .limit(query.limit);
    return rows.map(({ run, requesterName, at: when }) => ({ ...run, requesterName, key: { prefix: [when], suffix: [], id: run.id } }));
  }

  private failedShown(cutoffAt: Date): SQL {
    return and(eq(bookLevelRuns.status, 'failed'), isNull(bookLevelRuns.dismissedAt), sql`${bookLevelRuns.finishedAt} > ${cutoffAt}`)!;
  }

  private historyShown(cutoffAt: Date): SQL {
    return or(
      inArray(bookLevelRuns.status, ['completed', 'cancelled']),
      and(eq(bookLevelRuns.status, 'failed'), or(isNotNull(bookLevelRuns.dismissedAt), lte(bookLevelRuns.finishedAt, cutoffAt))),
    )!;
  }
}
