import { Inject, Injectable, Logger } from '@nestjs/common';
import { inArray, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { ReadAlongPair, ReadAlongRelinkReason } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import {
  pruneGoneAudiobooks,
  toReadAlongPair,
  type AudiobookRecordFate,
  type PrunedReadAlongPair,
  type ReadAlongPairEntry,
  type ReadAlongPairsStore,
} from './read-aloud-pairs-store';
import { ReadAlongPairsStorage, type PairsTx } from './read-along-pairs.storage';
import { ReadAlongRelinkProposalsRepository } from './read-along-relink-proposals.repository';

type Db = NodePgDatabase<typeof schema>;
type Runner = Pick<Db, 'select' | 'execute'>;

function storeKeys(store: ReadAlongPairsStore): number[] {
  return [...new Set([...Object.keys(store.pairs), ...Object.keys(store.dismissed), ...Object.keys(store.suggested)].map(Number))];
}

export type ReadAlongPairFileRow = {
  id: number;
  bookId: number;
  format: string | null;
  role: string;
  fileHash: string | null;
  mediaOverlayAvailable: boolean;
  libraryId?: number | null;
};

/** Where a paired ebook record is now: its library, or the book it was merged into when it is gone. */
export type ReadAlongPairOrigin = { libraryId: number | null; mergedInto: number | null };

/** `repaired`: the file was found again in the same ebook record under a new id, and that id is the one shown. */
export type ResolvedReadAlongPair = { pair: ReadAlongPair; state: 'ok' | 'needs_attention'; repaired: boolean };

export type ReadAlongPairInspection =
  | { kind: 'ok' }
  | { kind: 'lost' }
  | { kind: 'refresh'; file: ReadAlongPairFileRow }
  | { kind: 'relink'; file: ReadAlongPairFileRow; reason: ReadAlongRelinkReason };

const fileColumns = {
  id: schema.bookFiles.id,
  bookId: schema.bookFiles.bookId,
  format: schema.bookFiles.format,
  role: schema.bookFiles.role,
  fileHash: schema.bookFiles.fileHash,
  mediaOverlayAvailable: schema.bookFiles.mediaOverlayAvailable,
};

export function isPairableEpubFile(file: ReadAlongPairFileRow | undefined, ebookBookId: number): boolean {
  return (
    file !== undefined &&
    file.bookId === ebookBookId &&
    file.format?.toLowerCase() === 'epub' &&
    file.role === 'content' &&
    !file.mediaOverlayAvailable
  );
}

/**
 * The same book's copy first, then the lowest book and file id, so a hash shared by many books
 * resolves the same way every time. Another book only counts in the paired ebook's own library,
 * or, once that record was merged away, the book it was merged into: a hash never moves a pair
 * into a library nobody chose.
 */
export function pickFileByHash(
  rows: readonly ReadAlongPairFileRow[],
  entry: ReadAlongPairEntry,
  audiobookBookId: number,
  origin: ReadAlongPairOrigin = { libraryId: null, mergedInto: null },
): ReadAlongPairFileRow | null {
  if (!entry.fileHash) return null;
  const allowed = (row: ReadAlongPairFileRow) =>
    row.bookId === entry.ebookBookId || (origin.libraryId !== null ? row.libraryId === origin.libraryId : row.bookId === origin.mergedInto);
  const matches = rows
    .filter((row) => row.fileHash === entry.fileHash && row.bookId !== audiobookBookId && isPairableEpubFile(row, row.bookId) && allowed(row))
    .sort((a, b) => Number(b.bookId === entry.ebookBookId) - Number(a.bookId === entry.ebookBookId) || a.bookId - b.bookId || a.id - b.id);
  return matches[0] ?? null;
}

@Injectable()
export class ReadAloudPairsRepository {
  private readonly logger = new Logger(ReadAloudPairsRepository.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly storage: ReadAlongPairsStorage,
    private readonly proposals: ReadAlongRelinkProposalsRepository,
  ) {}

  read(): Promise<ReadAlongPairsStore> {
    return this.storage.read();
  }

  /** Read-modify-write under the pair lock; only the rows that changed are written. `actorId` is recorded on new dismissals. */
  update<T>(apply: (store: ReadAlongPairsStore, tx: PairsTx) => T | Promise<T>, actorId: number | null = null): Promise<T> {
    return this.storage.update(apply, actorId);
  }

  async findFiles(fileIds: readonly number[], runner: Runner = this.db): Promise<ReadAlongPairFileRow[]> {
    if (fileIds.length === 0) return [];
    return runner
      .select(fileColumns)
      .from(schema.bookFiles)
      .where(inArray(schema.bookFiles.id, [...new Set(fileIds)]));
  }

  private async findEpubFilesByHash(hashes: readonly string[], runner: Runner): Promise<ReadAlongPairFileRow[]> {
    if (hashes.length === 0) return [];
    const result = await runner.execute<{
      id: number;
      book_id: number;
      format: string | null;
      role: string;
      file_hash: string | null;
      library_id: number;
    }>(sql`
      SELECT f.id, f.book_id, f.format, f.role, f.file_hash, b.library_id
      FROM book_files f JOIN books b ON b.id = f.book_id
      WHERE f.file_hash = ANY(${sql.param([...new Set(hashes)])}::text[])
        AND lower(f.format) = 'epub' AND f.role = 'content' AND NOT f.media_overlay_available
    `);
    return result.rows.map((row) => ({
      id: row.id,
      bookId: row.book_id,
      format: row.format,
      role: row.role,
      fileHash: row.file_hash,
      mediaOverlayAvailable: false,
      libraryId: row.library_id,
    }));
  }

  private async findOrigins(bookIds: readonly number[], runner: Runner): Promise<Map<number, ReadAlongPairOrigin>> {
    if (bookIds.length === 0) return new Map();
    const result = await runner.execute<{ id: number; library_id: number | null; merged_into: number | null }>(sql`
      SELECT o.id, b.library_id, m.target_book_id AS merged_into
      FROM unnest(${sql.param([...new Set(bookIds)])}::int[]) AS o(id)
      LEFT JOIN books b ON b.id = o.id
      LEFT JOIN book_merges m ON m.source_book_id = o.id
    `);
    return new Map(result.rows.map((row) => [row.id, { libraryId: row.library_id, mergedInto: row.merged_into }]));
  }

  /**
   * Takes out the entries of audiobook records that were deleted, or moves them to the book a
   * record was merged into. A first read without the lock writes nothing while every record is
   * there; otherwise the fates are read again under the pair lock, in one statement, so a merge
   * that lands meanwhile is seen whole. Each removed pair is logged in full before the write.
   */
  async pruneGoneAudiobooks(): Promise<{ removed: PrunedReadAlongPair[]; moved: [number, number][] }> {
    const first = await this.findFates(storeKeys(await this.read()), this.db);
    if (![...first.values()].some((fate) => !fate.exists)) return { removed: [], moved: [] };
    return this.update(async (store, tx) => {
      const result = pruneGoneAudiobooks(store, await this.findFates(storeKeys(store), tx));
      // One line per pair, every field, so a removal can be put back by hand from the log.
      for (const pair of result.removed) {
        this.logger.log(
          `[read_aloud.pairs_prune] [start] audiobookBookId=${pair.audiobookBookId} ebookBookId=${pair.ebookBookId} ebookFileId=${pair.ebookFileId} fileHash=${pair.fileHash ?? 'none'} pairedAt=${pair.pairedAt} pairedBy=${pair.pairedBy ?? 'none'} source=${pair.source ?? 'manual'} language=${pair.language ?? 'none'} - pair of a deleted audiobook being removed`,
        );
      }
      // A proposed move belongs to the pair it was made for; the next index run proposes again for a pair that moved.
      await this.proposals.deleteFor([...result.removed.map((pair) => pair.audiobookBookId), ...result.moved.map(([from]) => from)], tx);
      return result;
    });
  }

  /**
   * A digest of what the index job's pair check reads: every stale pair with the pairable files
   * that carry its hash, and every proposal. The schedule queues a run only when it changed since
   * the last completed run, so pairs that stay as they are queue nothing.
   */
  async pairCheckFingerprint(): Promise<string> {
    const result = await this.db.execute<{ fingerprint: string }>(sql`
      SELECT md5(coalesce(string_agg(item, ',' ORDER BY item), '')) AS fingerprint FROM (
        SELECT p.audiobook_book_id || ':' || p.ebook_book_id || ':' || p.ebook_file_id || ':' || coalesce((
          SELECT string_agg(h.id || '@' || h.book_id, '/' ORDER BY h.id) FROM book_files h
          WHERE h.file_hash = p.ebook_file_hash AND lower(h.format) = 'epub' AND h.role = 'content' AND NOT h.media_overlay_available
        ), '') AS item
        FROM read_along_pairs p LEFT JOIN book_files f ON f.id = p.ebook_file_id
        WHERE f.id IS NULL OR f.book_id <> p.ebook_book_id OR lower(coalesce(f.format, '')) <> 'epub'
          OR f.role <> 'content' OR f.media_overlay_available
        UNION ALL
        SELECT 'proposal:' || r.audiobook_book_id || ':' || r.from_ebook_file_id || ':' || r.to_ebook_file_id || ':' || r.status
        FROM read_along_relink_proposals r
      ) items
    `);
    return result.rows[0]?.fingerprint ?? '';
  }

  /** Whether each record is there, and where a merged one went and whether that book is there, read in one statement. */
  private async findFates(bookIds: readonly number[], runner: Pick<PairsTx, 'execute'>): Promise<Map<number, AudiobookRecordFate>> {
    const fates = new Map<number, AudiobookRecordFate>();
    if (bookIds.length === 0) return fates;
    const result = await runner.execute<{ id: number; present: boolean; merged_into: number | null; target_present: boolean | null }>(sql`
      SELECT o.id, b.id IS NOT NULL AS present, m.target_book_id AS merged_into, t.id IS NOT NULL AS target_present
      FROM unnest(${sql.param([...new Set(bookIds)])}::int[]) AS o(id)
      LEFT JOIN books b ON b.id = o.id
      LEFT JOIN book_merges m ON m.source_book_id = o.id
      LEFT JOIN books t ON t.id = m.target_book_id
    `);
    for (const row of result.rows) {
      fates.set(Number(row.id), { exists: row.present, mergedInto: row.merged_into === null ? null : Number(row.merged_into) });
    }
    for (const row of result.rows) {
      if (row.merged_into !== null && !fates.has(Number(row.merged_into))) {
        fates.set(Number(row.merged_into), { exists: row.target_present === true, mergedInto: null });
      }
    }
    return fates;
  }

  /**
   * Where each pair's file is now. `refresh`: the same ebook record holds the file under a new id
   * (a rescan). `relink`: only another record holds it (a merge, or the same file in another
   * record of that library); a person decides that move. `lost`: nothing pairable has the hash.
   * Reads only.
   */
  async inspectPairs(
    entries: ReadonlyArray<readonly [number, ReadAlongPairEntry]>,
    runner: Runner = this.db,
  ): Promise<Map<number, ReadAlongPairInspection>> {
    const inspections = new Map<number, ReadAlongPairInspection>();
    if (entries.length === 0) return inspections;
    const files = new Map(
      (
        await this.findFiles(
          entries.map(([, entry]) => entry.ebookFileId),
          runner,
        )
      ).map((file) => [file.id, file]),
    );
    const stale = entries.filter(([, entry]) => !isPairableEpubFile(files.get(entry.ebookFileId), entry.ebookBookId));
    const hashed = stale.filter(([, entry]) => Boolean(entry.fileHash));
    const [hashRows, origins] = await Promise.all([
      this.findEpubFilesByHash(
        hashed.map(([, entry]) => entry.fileHash!),
        runner,
      ),
      this.findOrigins(
        hashed.map(([, entry]) => entry.ebookBookId),
        runner,
      ),
    ]);
    const staleIds = new Set(stale.map(([id]) => id));
    for (const [id, entry] of entries) {
      if (!staleIds.has(id)) {
        inspections.set(id, { kind: 'ok' });
        continue;
      }
      const origin = origins.get(entry.ebookBookId);
      const found = pickFileByHash(hashRows, entry, id, origin);
      if (!found) inspections.set(id, { kind: 'lost' });
      else if (found.bookId === entry.ebookBookId) inspections.set(id, { kind: 'refresh', file: found });
      else inspections.set(id, { kind: 'relink', file: found, reason: origin?.mergedInto === found.bookId ? 'merged' : 'same_file' });
    }
    return inspections;
  }

  /**
   * Every stored pair, checked against `book_files`, without writing. A file found again in the
   * same ebook record under a new id is used as is (the index job writes it); a pair whose file
   * is gone, or now only in another record, needs attention and is never dropped.
   */
  async resolvePairs(audiobookBookIds?: readonly number[]): Promise<ResolvedReadAlongPair[]> {
    const store = await this.read();
    const wanted = audiobookBookIds ? new Set(audiobookBookIds) : null;
    const entries = Object.entries(store.pairs)
      .map(([id, entry]) => [Number(id), entry] as const)
      .filter(([id]) => !wanted || wanted.has(id));
    const inspections = await this.inspectPairs(entries);
    return entries.map(([id, entry]) => {
      const inspection = inspections.get(id);
      if (inspection?.kind === 'refresh') {
        return { pair: toReadAlongPair(id, { ...entry, ebookFileId: inspection.file.id }), state: 'ok', repaired: true };
      }
      return { pair: toReadAlongPair(id, entry), state: inspection?.kind === 'ok' ? 'ok' : 'needs_attention', repaired: false };
    });
  }
}
