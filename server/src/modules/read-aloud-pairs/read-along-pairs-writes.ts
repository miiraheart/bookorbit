import { InternalServerErrorException } from '@nestjs/common';
import { inArray, sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import type { ReadAlongImportLink, ReadAlongImportPair, ReadAlongImportPlan } from './read-along-import';
import type { ReadAlongLinkRow, ReadAlongStoreChanges } from './read-along-store-rows';

type Db = NodePgDatabase<typeof schema>;
export type PairsTx = Parameters<Parameters<Db['transaction']>[0]>[0];
type LinkTable = typeof schema.readAlongDismissals | typeof schema.readAlongSuggestions;

/** Rows per statement: well under Postgres's 65,535 bind parameters at eight columns a row. */
export const READ_ALONG_WRITE_CHUNK = 1000;

export function chunks<T>(items: readonly T[], size = READ_ALONG_WRITE_CHUNK): T[][] {
  const out: T[][] = [];
  for (let start = 0; start < items.length; start += size) out.push(items.slice(start, start + size));
  return out;
}

/** What an import wrote against what it planned, read back in its own transaction. */
export class ReadAlongImportShortfallError extends InternalServerErrorException {
  constructor(readonly detail: string) {
    super('Read-along pairs could not be moved: the written rows do not match the old pairs');
  }
}

function linkIn(table: LinkTable, links: readonly ReadAlongLinkRow[]): SQL {
  return sql`(${table.audiobookBookId}, ${table.ebookBookId}) in (${sql.join(
    links.map((link) => sql`(${link.audiobookBookId}::int, ${link.ebookBookId}::int)`),
    sql`, `,
  )})`;
}

/**
 * Dismissal times that keep the order: each new dismissal is a millisecond after the one before, over
 * the whole list and not per chunk, so rows written together still read back in the order they were made.
 */
function ordered<T extends ReadAlongLinkRow>(links: readonly T[], from: Date, actorId: number | null) {
  return links.map((link, index) => ({ ...link, dismissedBy: actorId, dismissedAt: new Date(from.getTime() + index) }));
}

/** The same for suggestions, which are read back by when they were made. */
function orderedSuggestions<T extends ReadAlongLinkRow>(links: readonly T[], from: Date) {
  return links.map((link, index) => ({ ...link, createdAt: new Date(from.getTime() + index) }));
}

/** One statement per kind and chunk, never one per row: callers hold the pair lock while this runs. */
export async function writeStoreChanges(tx: PairsTx, changes: ReadAlongStoreChanges, actorId: number | null): Promise<void> {
  const pairs = schema.readAlongPairs;
  for (const rows of chunks(changes.upsertPairs)) {
    await tx
      .insert(pairs)
      .values(rows)
      .onConflictDoUpdate({
        target: pairs.audiobookBookId,
        set: {
          ebookBookId: sql`excluded.ebook_book_id`,
          ebookFileId: sql`excluded.ebook_file_id`,
          ebookFileHash: sql`excluded.ebook_file_hash`,
          language: sql`excluded.language`,
          source: sql`excluded.source`,
          pairedBy: sql`excluded.paired_by`,
          pairedAt: sql`excluded.paired_at`,
        },
      });
  }
  for (const ids of chunks(changes.deletePairs)) await tx.delete(pairs).where(inArray(pairs.audiobookBookId, ids));
  for (const rows of chunks(ordered(changes.addDismissals, new Date(), actorId))) {
    await tx.insert(schema.readAlongDismissals).values(rows).onConflictDoNothing();
  }
  for (const rows of chunks(changes.removeDismissals)) await tx.delete(schema.readAlongDismissals).where(linkIn(schema.readAlongDismissals, rows));
  for (const rows of chunks(orderedSuggestions(changes.addSuggestions, new Date()))) {
    await tx.insert(schema.readAlongSuggestions).values(rows).onConflictDoNothing();
  }
  for (const rows of chunks(changes.removeSuggestions)) await tx.delete(schema.readAlongSuggestions).where(linkIn(schema.readAlongSuggestions, rows));
}

export type ReadAlongImportWritten = Record<'pairs' | 'dismissals' | 'suggestions', number>;

/**
 * Writes a plan in chunks, then reads every planned row back by key in the same transaction. A row
 * already there is kept (only a suggestion can be, written while the move waited), so a pair or a
 * link that is missing or different is a shortfall: it throws and the transaction writes nothing.
 */
export async function writeImportPlan(tx: PairsTx, plan: ReadAlongImportPlan, at: Date): Promise<ReadAlongImportWritten> {
  for (const rows of chunks(plan.pairs)) await tx.insert(schema.readAlongPairs).values(rows).onConflictDoNothing();
  for (const rows of chunks(ordered(plan.dismissals, at, null))) await tx.insert(schema.readAlongDismissals).values(rows).onConflictDoNothing();
  for (const rows of chunks(orderedSuggestions(plan.suggestions, at)))
    await tx.insert(schema.readAlongSuggestions).values(rows).onConflictDoNothing();
  const written = { pairs: await countSamePairs(tx, plan.pairs), dismissals: 0, suggestions: 0 };
  written.dismissals = await countLinks(tx, schema.readAlongDismissals, plan.dismissals);
  written.suggestions = await countLinks(tx, schema.readAlongSuggestions, plan.suggestions);
  const { counts } = plan;
  if (written.pairs !== counts.pairs || written.dismissals !== counts.dismissals || written.suggestions !== counts.suggestions) {
    throw new ReadAlongImportShortfallError(`planned ${JSON.stringify(counts)}, in the tables ${JSON.stringify(written)}`);
  }
  return written;
}

async function countSamePairs(tx: PairsTx, planned: readonly ReadAlongImportPair[]): Promise<number> {
  const t = schema.readAlongPairs;
  let same = 0;
  for (const rows of chunks(planned)) {
    const stored = new Map(
      (
        await tx
          .select()
          .from(t)
          .where(
            inArray(
              t.audiobookBookId,
              rows.map((row) => row.audiobookBookId),
            ),
          )
      ).map((row) => [row.audiobookBookId, row]),
    );
    for (const row of rows) {
      const found = stored.get(row.audiobookBookId);
      if (
        found &&
        found.ebookBookId === row.ebookBookId &&
        found.ebookFileId === row.ebookFileId &&
        found.ebookFileHash === row.ebookFileHash &&
        found.language === row.language &&
        found.source === row.source &&
        found.pairedBy === row.pairedBy &&
        found.pairedAt.getTime() === row.pairedAt.getTime()
      ) {
        same += 1;
      }
    }
  }
  return same;
}

async function countLinks(tx: PairsTx, table: LinkTable, planned: readonly ReadAlongImportLink[]): Promise<number> {
  let found = 0;
  for (const rows of chunks(planned)) {
    const [row] = await tx
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(table)
      .where(linkIn(table, rows));
    found += row?.count ?? 0;
  }
  return found;
}
