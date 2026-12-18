import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNotNull, isNull, lt, lte, or, sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { JobView } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import {
  bookLevelRuns,
  lexiconForms,
  lexiconLemmas,
  lexicons,
  users,
  type BookLevelRun,
  type BookLevelRunTrigger,
  type Lexicon,
} from '../../db/schema';
import { afterPosition, keysetOrder, microseconds, type JobKey, type JobPosition, type KeysetColumns } from '../jobs/job-keyset';
import type { BuiltLexicon } from './lexicon-file';

type Db = NodePgDatabase<typeof schema>;

/** Serializes queueing and claiming runs across server instances. */
const RUN_LOCK = 'book_level_runs';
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

export interface RunEnding {
  errorCode?: string | null;
  lexiconId?: number | null;
  lexiconImported?: boolean | null;
}

@Injectable()
export class BookLevelsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async latestLexicon(): Promise<Lexicon | null> {
    const [row] = await this.db.select().from(lexicons).orderBy(desc(lexicons.importedAt), desc(lexicons.id)).limit(1);
    return row ?? null;
  }

  async lexiconBySha(sha256: string): Promise<Lexicon | null> {
    const [row] = await this.db.select().from(lexicons).where(eq(lexicons.sha256, sha256));
    return row ?? null;
  }

  /**
   * Stores a word list in one transaction: all of it, or nothing. A file already stored (by an earlier run,
   * or by another instance at the same moment) is not stored twice: `imported` is false and its row is returned.
   */
  async saveLexicon(meta: { language: string; name: string; sha256: string }, built: BuiltLexicon): Promise<{ lexicon: Lexicon; imported: boolean }> {
    return await this.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(lexicons)
        .values({ ...meta, formCount: built.forms.size, lemmaCount: built.lemmas.size })
        .onConflictDoNothing({ target: lexicons.sha256 })
        .returning();
      if (!created) {
        const [existing] = await tx.select().from(lexicons).where(eq(lexicons.sha256, meta.sha256));
        return { lexicon: existing!, imported: false };
      }
      const forms = [...built.forms].map(([form, lemma]) => ({ lexiconId: created.id, form, lemma }));
      for (let start = 0; start < forms.length; start += BATCH) await tx.insert(lexiconForms).values(forms.slice(start, start + BATCH));
      const lemmas = [...built.lemmas].map(([lemma, { freq, rank }]) => ({ lexiconId: created.id, lemma, freq, rank }));
      for (let start = 0; start < lemmas.length; start += BATCH) await tx.insert(lexiconLemmas).values(lemmas.slice(start, start + BATCH));
      return { lexicon: created, imported: true };
    });
  }

  /**
   * Asks for a run. A run already waiting is the answer; one waiting on the owner (word list missing) is
   * queued again rather than doubled.
   */
  async queue(trigger: BookLevelRunTrigger, requestedByUserId: number | null, retryOfRunId: number | null = null): Promise<BookLevelRun> {
    return await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${RUN_LOCK}))`);
      const [queued] = await tx.select().from(bookLevelRuns).where(eq(bookLevelRuns.status, 'queued'));
      if (queued) return queued;
      const [waiting] = await tx
        .update(bookLevelRuns)
        .set({ status: 'queued', errorCode: null, requestedByUserId, startedAt: null, heartbeatAt: null })
        .where(eq(bookLevelRuns.status, 'needs-you'))
        .returning();
      if (waiting) return waiting;
      const [created] = await tx.insert(bookLevelRuns).values({ trigger, status: 'queued', requestedByUserId, retryOfRunId }).returning();
      return created!;
    });
  }

  /** Moves the oldest waiting run to running, unless one already runs (here or on another instance). */
  async claim(): Promise<BookLevelRun | null> {
    return await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${RUN_LOCK}))`);
      const [active] = await tx.select({ id: bookLevelRuns.id }).from(bookLevelRuns).where(eq(bookLevelRuns.status, 'running'));
      if (active) return null;
      const now = new Date();
      const [claimed] = await tx
        .update(bookLevelRuns)
        .set({ status: 'running', phase: 'lexicon', startedAt: now, heartbeatAt: now })
        .where(eq(bookLevelRuns.status, 'queued'))
        .returning();
      return claimed ?? null;
    });
  }

  async heartbeat(id: number): Promise<void> {
    await this.db
      .update(bookLevelRuns)
      .set({ heartbeatAt: new Date() })
      .where(and(eq(bookLevelRuns.id, id), eq(bookLevelRuns.status, 'running')));
  }

  /** Ends a running run; one already ended (cancelled or swept meanwhile) keeps its ending. */
  async finish(id: number, status: 'completed' | 'failed', ending: RunEnding = {}): Promise<BookLevelRun | null> {
    const [row] = await this.db
      .update(bookLevelRuns)
      .set({
        status,
        finishedAt: new Date(),
        errorCode: ending.errorCode ?? null,
        lexiconId: ending.lexiconId ?? null,
        lexiconImported: ending.lexiconImported ?? null,
      })
      .where(and(eq(bookLevelRuns.id, id), eq(bookLevelRuns.status, 'running')))
      .returning();
    return row ?? null;
  }

  /**
   * A running run that cannot go on without the owner waits, and asking again queues it. When another run is
   * already queued, that one does the waiting instead: this run ends (`superseded`), so a waiting run and a
   * queued one never stand side by side.
   */
  async needsYou(id: number, errorCode: string): Promise<BookLevelRun | null> {
    return await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${RUN_LOCK}))`);
      const [queued] = await tx.select({ id: bookLevelRuns.id }).from(bookLevelRuns).where(eq(bookLevelRuns.status, 'queued'));
      const [row] = await tx
        .update(bookLevelRuns)
        .set(
          queued
            ? { status: 'cancelled', errorCode: 'superseded', finishedAt: new Date() }
            : { status: 'needs-you', errorCode, heartbeatAt: new Date() },
        )
        .where(and(eq(bookLevelRuns.id, id), eq(bookLevelRuns.status, 'running')))
        .returning();
      return row ?? null;
    });
  }

  /** Only a run that has not started, or waits on the owner: the import itself is one transaction of seconds. */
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

  async latestRun(): Promise<BookLevelRun | null> {
    const [row] = await this.db.select().from(bookLevelRuns).orderBy(desc(bookLevelRuns.createdAt), desc(bookLevelRuns.id)).limit(1);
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

  /** The running run, then the waiting one, in the bands every type shares (0 running, 1 queued). */
  private async queuePage(query: BookLevelRunPageQuery): Promise<BookLevelRunPageRow[]> {
    const group = sql<number>`case when ${bookLevelRuns.status} = 'running' then 0 else 1 end`;
    const at = sql`case when ${bookLevelRuns.status} = 'running' then coalesce(${bookLevelRuns.startedAt}, ${bookLevelRuns.createdAt}) else ${bookLevelRuns.createdAt} end`;
    const columns: KeysetColumns = {
      // A cast, not a bare 0: ORDER BY reads a bare integer as a column position.
      prefix: [
        { kind: 'number', expr: group },
        { kind: 'number', expr: sql`0::int` },
      ],
      suffix: [{ kind: 'time', expr: at }],
      id: { kind: 'number', expr: sql`${bookLevelRuns.id}` },
    };
    const rows = await this.db
      .select({ run: bookLevelRuns, requesterName: users.name, group: sql<number>`${group}`.mapWith(Number), at: microseconds(at) })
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
    return rows.map(({ run, requesterName, group: band, at: since }) => ({
      ...run,
      requesterName,
      key: { prefix: [band, 0], suffix: [since], id: run.id },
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
