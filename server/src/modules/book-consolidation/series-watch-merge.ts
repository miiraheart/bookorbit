import { sql } from 'drizzle-orm';

import type { ConsolidationTx as Tx } from './book-consolidation.repository';

/**
 * Series catalogue, follow and upgrade rows on a book merge. Volume links, the confirm queue and
 * follow prompts move to the kept book; where the kept book already has the same pair, that row
 * stays and the moved one goes. A followed format satisfied or upgraded from the merged-away book
 * points at the kept one. An upgrade whose two copies are now one book has nothing left to ask.
 * None of these tables keep book ids in JSON.
 */
export async function mergeSeriesWatchRows(tx: Tx, targetBookId: number, sourceBookId: number): Promise<void> {
  const k = targetBookId;
  const s = sourceBookId;
  await tx.execute(sql`
    insert into series_volume_books (volume_id, book_id, origin, matched_by, created_at)
    select volume_id, ${k}, origin, matched_by, created_at from series_volume_books where book_id = ${s}
    on conflict do nothing
  `);
  await tx.execute(sql`delete from series_volume_books where book_id = ${s}`);
  await tx.execute(sql`
    update series_match_queue q set book_id = ${k}
    where q.book_id = ${s} and not exists (select 1 from series_match_queue t where t.volume_id = q.volume_id and t.book_id = ${k})
  `);
  await tx.execute(sql`delete from series_match_queue where book_id = ${s}`);
  await tx.execute(sql`
    update series_follow_prompts p set book_id = ${k}
    where p.book_id = ${s}
      and not exists (select 1 from series_follow_prompts t where t.user_id = p.user_id and t.series_id = p.series_id and t.book_id = ${k})
  `);
  await tx.execute(sql`delete from series_follow_prompts where book_id = ${s}`);
  await tx.execute(sql`update watch_tracks set satisfied_book_id = ${k}, updated_at = now() where satisfied_book_id = ${s}`);
  await tx.execute(sql`update watch_tracks set upgrade_from_book_id = ${k}, updated_at = now() where upgrade_from_book_id = ${s}`);
  // An upgrade whose two copies are now one book has nothing left to ask.
  await tx.execute(sql`delete from watch_upgrades where (old_book_id = ${s} and new_book_id = ${k}) or (old_book_id = ${k} and new_book_id = ${s})`);
  await tx.execute(sql`
    update watch_upgrades u set old_book_id = ${k}
    where u.old_book_id = ${s} and not exists (select 1 from watch_upgrades t where t.old_book_id = ${k} and t.new_book_id = u.new_book_id)
  `);
  await tx.execute(sql`
    update watch_upgrades u set new_book_id = ${k}
    where u.new_book_id = ${s} and not exists (select 1 from watch_upgrades t where t.new_book_id = ${k} and t.old_book_id = u.old_book_id)
  `);
  await tx.execute(sql`delete from watch_upgrades where old_book_id = ${s} or new_book_id = ${s}`);
}
