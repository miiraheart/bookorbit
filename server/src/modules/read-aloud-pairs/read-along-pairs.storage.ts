import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { parseReadAlongPairsStore, READ_ALOUD_PAIRS_SETTING_KEY, type ReadAlongPairsStore } from './read-aloud-pairs-store';
import { planReadAlongImport, type ReadAlongImportExisting, type ReadAlongImportPlan } from './read-along-import';

export type { ReadAlongImportPlan, ReadAlongImportSkip } from './read-along-import';
export { UnreadablePairsStoreError } from './read-aloud-pairs-store';
import { diffReadAlongStores, storeFromRows, type ReadAlongLinkRow, type ReadAlongStoreChanges } from './read-along-store-rows';

type Db = NodePgDatabase<typeof schema>;
export type PairsTx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Runner = Pick<Db, 'select' | 'execute'>;

/** What the import wrote, by kind; a row already there is left as it is. */
export type ReadAlongImportWritten = Record<'pairs' | 'dismissals' | 'suggestions', number>;

/** The report key a completed index run carries once the old row has been read into the tables. */
export const READ_ALONG_IMPORT_REPORT_KEY = 'import';

/**
 * The read-along pairs, dismissals and suggestions tables. Writes from any caller run one at a time
 * under one advisory lock and write only the rows that changed. Nothing is read or written before
 * the old `read_aloud_pairs_v1` row has been imported, so no caller sees the pairs missing.
 */
@Injectable()
export class ReadAlongPairsStorage {
  private importSeen = false;

  constructor(@Inject(DB) private readonly db: Db) {}

  async read(): Promise<ReadAlongPairsStore> {
    await this.requireImported();
    return this.load(this.db);
  }

  async update<T>(apply: (store: ReadAlongPairsStore, tx: PairsTx) => T | Promise<T>, actorId: number | null = null): Promise<T> {
    await this.requireImported();
    return this.db.transaction(async (tx) => {
      await this.lock(tx);
      const store = await this.load(tx);
      const before = structuredClone(store);
      const result = await apply(store, tx);
      await this.write(tx, diffReadAlongStores(before, store), actorId);
      return result;
    });
  }

  /**
   * What importing the old settings row would write, checked against the row; nothing is written.
   * Throws `UnreadablePairsStoreError` for a row it cannot read at all.
   */
  async planImport(): Promise<ReadAlongImportPlan> {
    const raw = await this.readLegacyRow();
    const store = parseReadAlongPairsStore(raw);
    const bookIds = [
      ...Object.keys(store.pairs).map(Number),
      ...Object.values(store.pairs).map((entry) => entry.ebookBookId),
      ...(['dismissed', 'suggested'] as const).flatMap((field) => Object.entries(store[field]).flatMap(([key, ids]) => [Number(key), ...ids])),
    ];
    const userIds = Object.values(store.pairs).flatMap((entry) => (entry.pairedBy === null ? [] : [entry.pairedBy]));
    return planReadAlongImport(raw, await this.existing(bookIds, userIds));
  }

  /** The old settings row as stored, for the import. It is only ever read. */
  private async readLegacyRow(): Promise<string | null> {
    const [row] = await this.db
      .select({ value: schema.appSettings.value })
      .from(schema.appSettings)
      .where(eq(schema.appSettings.key, READ_ALOUD_PAIRS_SETTING_KEY));
    return row?.value ?? null;
  }

  /** The books and users of these ids that exist, for the import plan. */
  private async existing(bookIds: readonly number[], userIds: readonly number[]): Promise<ReadAlongImportExisting> {
    const [books, users] = await Promise.all([
      bookIds.length === 0
        ? []
        : this.db
            .select({ id: schema.books.id })
            .from(schema.books)
            .where(inArray(schema.books.id, [...new Set(bookIds)])),
      userIds.length === 0
        ? []
        : this.db
            .select({ id: schema.users.id })
            .from(schema.users)
            .where(inArray(schema.users.id, [...new Set(userIds)])),
    ]);
    return { books: new Set(books.map((row) => row.id)), users: new Set(users.map((row) => row.id)) };
  }

  /** Writes a checked plan under the pair lock. A row already in a table wins, so running it again changes nothing. */
  async writeImport(plan: ReadAlongImportPlan): Promise<ReadAlongImportWritten> {
    return this.db.transaction(async (tx) => {
      await this.lock(tx);
      const pairs = plan.pairs.length
        ? await tx.insert(schema.readAlongPairs).values(plan.pairs).onConflictDoNothing().returning({ id: schema.readAlongPairs.audiobookBookId })
        : [];
      const dismissals = plan.dismissals.length
        ? await tx
            .insert(schema.readAlongDismissals)
            .values(plan.dismissals)
            .onConflictDoNothing()
            .returning({ id: schema.readAlongDismissals.audiobookBookId })
        : [];
      const suggestions = plan.suggestions.length
        ? await tx
            .insert(schema.readAlongSuggestions)
            .values(plan.suggestions)
            .onConflictDoNothing()
            .returning({ id: schema.readAlongSuggestions.audiobookBookId })
        : [];
      return { pairs: pairs.length, dismissals: dismissals.length, suggestions: suggestions.length };
    });
  }

  /** True once an index run has completed the import. Cached once true: an import is never undone. */
  async isImported(): Promise<boolean> {
    if (this.importSeen) return true;
    const result = await this.db.execute<{ done: boolean }>(sql`
      SELECT EXISTS (
        SELECT 1 FROM ${schema.readAlongIndexRuns}
        WHERE ${schema.readAlongIndexRuns.status} = 'completed' AND ${schema.readAlongIndexRuns.report} ? ${READ_ALONG_IMPORT_REPORT_KEY}
      ) AS done
    `);
    this.importSeen = result.rows[0]?.done === true;
    return this.importSeen;
  }

  private async requireImported(): Promise<void> {
    if (!(await this.isImported())) {
      throw new ServiceUnavailableException('Read-along pairs are being moved to their new storage. Try again in a minute.');
    }
  }

  private async lock(tx: PairsTx): Promise<void> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${READ_ALOUD_PAIRS_SETTING_KEY})::bigint)`);
  }

  private async load(runner: Runner): Promise<ReadAlongPairsStore> {
    const pairs = await runner.select().from(schema.readAlongPairs);
    const dismissals = await runner
      .select({ audiobookBookId: schema.readAlongDismissals.audiobookBookId, ebookBookId: schema.readAlongDismissals.ebookBookId })
      .from(schema.readAlongDismissals)
      .orderBy(schema.readAlongDismissals.dismissedAt, schema.readAlongDismissals.ebookBookId);
    const suggestions = await runner
      .select({ audiobookBookId: schema.readAlongSuggestions.audiobookBookId, ebookBookId: schema.readAlongSuggestions.ebookBookId })
      .from(schema.readAlongSuggestions)
      .orderBy(schema.readAlongSuggestions.createdAt, schema.readAlongSuggestions.ebookBookId);
    return storeFromRows(pairs, dismissals, suggestions);
  }

  private async write(tx: PairsTx, changes: ReadAlongStoreChanges, actorId: number | null): Promise<void> {
    for (const row of changes.upsertPairs) {
      await tx
        .insert(schema.readAlongPairs)
        .values(row)
        .onConflictDoUpdate({
          target: schema.readAlongPairs.audiobookBookId,
          set: {
            ebookBookId: row.ebookBookId,
            ebookFileId: row.ebookFileId,
            ebookFileHash: row.ebookFileHash,
            language: row.language,
            source: row.source,
            pairedBy: row.pairedBy,
            pairedAt: row.pairedAt,
          },
        });
    }
    if (changes.deletePairs.length) await tx.delete(schema.readAlongPairs).where(inArray(schema.readAlongPairs.audiobookBookId, changes.deletePairs));
    if (changes.addDismissals.length) {
      await tx
        .insert(schema.readAlongDismissals)
        .values(changes.addDismissals.map((link) => ({ ...link, dismissedBy: actorId })))
        .onConflictDoNothing();
    }
    for (const link of changes.removeDismissals) await tx.delete(schema.readAlongDismissals).where(linkIs(schema.readAlongDismissals, link));
    if (changes.addSuggestions.length) await tx.insert(schema.readAlongSuggestions).values(changes.addSuggestions).onConflictDoNothing();
    for (const link of changes.removeSuggestions) await tx.delete(schema.readAlongSuggestions).where(linkIs(schema.readAlongSuggestions, link));
  }
}

function linkIs(table: typeof schema.readAlongDismissals | typeof schema.readAlongSuggestions, link: ReadAlongLinkRow) {
  return and(eq(table.audiobookBookId, link.audiobookBookId), eq(table.ebookBookId, link.ebookBookId));
}
