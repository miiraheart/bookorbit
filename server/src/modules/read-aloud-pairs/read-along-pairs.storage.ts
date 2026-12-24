import { Inject, Injectable, InternalServerErrorException, ServiceUnavailableException } from '@nestjs/common';
import { eq, inArray, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { parseReadAlongPairsStore, READ_ALOUD_PAIRS_SETTING_KEY, type ReadAlongPairsStore } from './read-aloud-pairs-store';
import { planReadAlongImport, type ReadAlongImportPlan } from './read-along-import';
import { chunks, writeImportPlan, writeStoreChanges, type PairsTx, type ReadAlongImportWritten } from './read-along-pairs-writes';
import { diffReadAlongStores, storeFromRows, type ReadAlongStoreChanges } from './read-along-store-rows';

export type { ReadAlongImportPlan } from './read-along-import';
export type { PairsTx, ReadAlongImportWritten } from './read-along-pairs-writes';
export { ReadAlongImportShortfallError } from './read-along-pairs-writes';
export { UnreadablePairsStoreError } from './read-aloud-pairs-store';

type Db = NodePgDatabase<typeof schema>;
type Runner = Pick<Db, 'select' | 'execute'>;

/** The report key a completed index run carries once the old row has been read into the tables. */
export const READ_ALONG_IMPORT_REPORT_KEY = 'import';
/** Ids per read: three statements each, far under the bind limit. */
const READ_ALONG_READ_CHUNK = 10_000;
/** The coded refusal of a pair change made while the pairs still live in the old row. */
export const READ_ALONG_PAIRS_MOVING_ERROR = 'read_along_pairs_moving';

export function isPairsMoving(error: unknown): boolean {
  if (!(error instanceof ServiceUnavailableException)) return false;
  const body = error.getResponse();
  return typeof body === 'object' && body !== null && (body as { errorCode?: unknown }).errorCode === READ_ALONG_PAIRS_MOVING_ERROR;
}

/** Only suggestions are added while the pairs wait for the move: the import keeps a row already there, so none is lost or undone. */
function onlyAddsSuggestions(changes: ReadAlongStoreChanges): boolean {
  return (
    changes.upsertPairs.length === 0 &&
    changes.deletePairs.length === 0 &&
    changes.addDismissals.length === 0 &&
    changes.removeDismissals.length === 0 &&
    changes.removeSuggestions.length === 0
  );
}

function touchedKeys(changes: ReadAlongStoreChanges): number[] {
  return [
    ...changes.upsertPairs.map((row) => row.audiobookBookId),
    ...changes.deletePairs,
    ...[...changes.addDismissals, ...changes.removeDismissals, ...changes.addSuggestions, ...changes.removeSuggestions].map(
      (link) => link.audiobookBookId,
    ),
  ];
}

function only(store: ReadAlongPairsStore, ids: ReadonlySet<number>): ReadAlongPairsStore {
  const pick = <T>(entries: Record<string, T>) => Object.fromEntries(Object.entries(entries).filter(([key]) => ids.has(Number(key))));
  return { version: store.version, pairs: pick(store.pairs), dismissed: pick(store.dismissed), suggested: pick(store.suggested) };
}

/**
 * The read-along pairs, dismissals and suggestions. A caller names the audiobooks it needs, and only
 * their rows are read and written; leaving them out reads every row. Writes run one at a time under
 * one advisory lock, in a statement per kind of change.
 *
 * Until an index run has moved the old `read_aloud_pairs_v1` row into the tables, the pairs are
 * served from that row, read only, and a change is refused with a coded error, except one that only
 * adds suggestions, which goes to the tables and is kept by the move.
 */
@Injectable()
export class ReadAlongPairsStorage {
  private importSeen = false;

  constructor(@Inject(DB) private readonly db: Db) {}

  async read(audiobookBookIds?: readonly number[]): Promise<ReadAlongPairsStore> {
    const ids = audiobookBookIds ? new Set(audiobookBookIds) : null;
    if (!(await this.isImported())) {
      const legacy = parseReadAlongPairsStore(await this.readLegacyRow(this.db));
      return ids ? only(legacy, ids) : legacy;
    }
    return this.db.transaction((tx) => this.load(tx, ids), { isolationLevel: 'repeatable read', accessMode: 'read only' });
  }

  /**
   * Read-modify-write of the named audiobooks (every row when none are named) under the pair lock.
   * `actorId` is recorded on new dismissals. A change to an audiobook it did not read is refused,
   * since that row was never compared.
   */
  async update<T>(
    apply: (store: ReadAlongPairsStore, tx: PairsTx) => T | Promise<T>,
    actorId: number | null = null,
    audiobookBookIds?: readonly number[],
  ): Promise<T> {
    const ids = audiobookBookIds ? new Set(audiobookBookIds) : null;
    return this.db.transaction(async (tx) => {
      await this.lock(tx);
      const imported = await this.isImported(tx);
      const store = imported ? await this.load(tx, ids) : this.legacyStore(await this.readLegacyRow(tx), ids);
      const before = structuredClone(store);
      const result = await apply(store, tx);
      const changes = diffReadAlongStores(before, store);
      if (ids && touchedKeys(changes).some((id) => !ids.has(id))) {
        throw new InternalServerErrorException('A read-along pair change touched an audiobook it did not read');
      }
      if (!imported && !onlyAddsSuggestions(changes)) {
        throw new ServiceUnavailableException({
          errorCode: READ_ALONG_PAIRS_MOVING_ERROR,
          message: 'Read-along pairs are being moved to their new storage; they can be read but not changed until the move has finished.',
        });
      }
      await writeStoreChanges(tx, changes, actorId);
      return result;
    });
  }

  /**
   * Plans and writes the import under the pair lock, from the row as it is under that lock, and reads
   * every row back before committing; a shortfall throws and nothing is written. Running it again
   * changes nothing.
   */
  async writeImport(now: Date): Promise<{ plan: ReadAlongImportPlan; written: ReadAlongImportWritten }> {
    return this.db.transaction(async (tx) => {
      await this.lock(tx);
      const raw = await this.readLegacyRow(tx);
      const store = parseReadAlongPairsStore(raw);
      const userIds = Object.values(store.pairs).flatMap((entry) => (entry.pairedBy === null ? [] : [entry.pairedBy]));
      const plan = planReadAlongImport(raw, { users: await this.existingUsers(userIds, tx) }, now);
      return { plan, written: await writeImportPlan(tx, plan, now) };
    });
  }

  /** A digest of the old row, so a run that failed on it is not repeated at every boot while it is the same. */
  async legacyDigest(): Promise<string | null> {
    const result = await this.db.execute<{ digest: string | null }>(
      sql`SELECT md5(value) AS digest FROM ${schema.appSettings} WHERE ${schema.appSettings.key} = ${READ_ALOUD_PAIRS_SETTING_KEY}`,
    );
    return result.rows[0]?.digest ?? null;
  }

  /** True once an index run has completed the import. Cached once true: an import is never undone. */
  async isImported(runner: Runner = this.db): Promise<boolean> {
    if (this.importSeen) return true;
    const result = await runner.execute<{ done: boolean }>(sql`
      SELECT EXISTS (
        SELECT 1 FROM ${schema.readAlongIndexRuns}
        WHERE ${schema.readAlongIndexRuns.status} = 'completed' AND ${schema.readAlongIndexRuns.report} ? ${READ_ALONG_IMPORT_REPORT_KEY}
      ) AS done
    `);
    this.importSeen = result.rows[0]?.done === true;
    return this.importSeen;
  }

  private legacyStore(raw: string | null, ids: ReadonlySet<number> | null): ReadAlongPairsStore {
    const legacy = parseReadAlongPairsStore(raw);
    return ids ? only(legacy, ids) : legacy;
  }

  private async readLegacyRow(runner: Runner): Promise<string | null> {
    const [row] = await runner
      .select({ value: schema.appSettings.value })
      .from(schema.appSettings)
      .where(eq(schema.appSettings.key, READ_ALOUD_PAIRS_SETTING_KEY));
    return row?.value ?? null;
  }

  private async existingUsers(userIds: readonly number[], runner: Runner = this.db): Promise<Set<number>> {
    if (userIds.length === 0) return new Set();
    const rows = await runner
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(inArray(schema.users.id, [...new Set(userIds)]));
    return new Set(rows.map((row) => row.id));
  }

  private async lock(tx: PairsTx): Promise<void> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${READ_ALOUD_PAIRS_SETTING_KEY})::bigint)`);
  }

  /** The audiobooks paired with this ebook record, from its index, or from the old row before the move. */
  async audiobooksPairedWith(ebookBookId: number): Promise<number[]> {
    if (!(await this.isImported())) {
      const legacy = parseReadAlongPairsStore(await this.readLegacyRow(this.db));
      return Object.entries(legacy.pairs)
        .filter(([, entry]) => entry.ebookBookId === ebookBookId)
        .map(([key]) => Number(key));
    }
    const rows = await this.db
      .select({ id: schema.readAlongPairs.audiobookBookId })
      .from(schema.readAlongPairs)
      .where(eq(schema.readAlongPairs.ebookBookId, ebookBookId));
    return rows.map((row) => row.id);
  }

  /** Every row of the named audiobooks, a chunk of ids per statement, or every row when none are named. */
  private async load(runner: Runner, ids: ReadonlySet<number> | null): Promise<ReadAlongPairsStore> {
    if (!ids) return this.loadKeys(runner, null);
    const parts: ReadAlongPairsStore[] = [];
    for (const keys of chunks([...ids], READ_ALONG_READ_CHUNK)) parts.push(await this.loadKeys(runner, keys));
    return parts.reduce(
      (all, part) => ({
        ...all,
        pairs: { ...all.pairs, ...part.pairs },
        dismissed: { ...all.dismissed, ...part.dismissed },
        suggested: { ...all.suggested, ...part.suggested },
      }),
      storeFromRows([], [], []),
    );
  }

  private async loadKeys(runner: Runner, keys: number[] | null): Promise<ReadAlongPairsStore> {
    const { readAlongPairs: pairs, readAlongDismissals: dismissed, readAlongSuggestions: suggested } = schema;
    const pairRows = await runner
      .select()
      .from(pairs)
      .where(keys ? inArray(pairs.audiobookBookId, keys) : undefined);
    const dismissals = await runner
      .select({ audiobookBookId: dismissed.audiobookBookId, ebookBookId: dismissed.ebookBookId })
      .from(dismissed)
      .where(keys ? inArray(dismissed.audiobookBookId, keys) : undefined)
      .orderBy(dismissed.dismissedAt, dismissed.ebookBookId);
    const suggestions = await runner
      .select({ audiobookBookId: suggested.audiobookBookId, ebookBookId: suggested.ebookBookId })
      .from(suggested)
      .where(keys ? inArray(suggested.audiobookBookId, keys) : undefined)
      .orderBy(suggested.createdAt, suggested.ebookBookId);
    return storeFromRows(pairRows, dismissals, suggestions);
  }
}
