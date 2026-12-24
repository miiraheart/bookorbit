import { BOOK_COMPLETION_TERMINAL_STATES, READ_ALOUD_FOLLOWED_JOB_STATUSES, type BookCompletionState } from '@bookorbit/types';
import { sql } from 'drizzle-orm';

import type { ConsolidationTx as Tx } from './book-consolidation.repository';

interface CompletionRow {
  id: number;
  user_id: number;
  ebook_book_id: number | null;
  audiobook_book_id: number | null;
  state: BookCompletionState;
  updated_at: Date;
  /** Its recorded job is on the kept book and still runs or ended well; a job on the merged-away book goes with it. */
  follows_job: boolean;
}

/** A row already following its read-along job: the job, not a person, takes it on from here. */
const FOLLOWING_A_JOB: readonly BookCompletionState[] = ['building', 'review'];

const PROGRESS: readonly BookCompletionState[] = ['failed', 'attention', 'waiting', 'linking', 'pairing', 'building', 'review', 'ready'];

/** The more advanced of two "complete" rows: further along, then the one touched last, then the newer. */
export function moreAdvanced<T extends Pick<CompletionRow, 'id' | 'state' | 'updated_at'>>(a: T, b: T): T {
  const byState = PROGRESS.indexOf(a.state) - PROGRESS.indexOf(b.state);
  if (byState !== 0) return byState > 0 ? a : b;
  const byTime = new Date(a.updated_at).getTime() - new Date(b.updated_at).getTime();
  if (byTime !== 0) return byTime > 0 ? a : b;
  return a.id > b.id ? a : b;
}

async function dropFor(tx: Tx, loserId: number, keeperId: number): Promise<void> {
  await tx.execute(sql`update book_request_bulk_items set completion_id = ${keeperId}, updated_at = now() where completion_id = ${loserId}`);
  await tx.execute(sql`delete from book_completions where id = ${loserId}`);
}

/**
 * "Complete" rows and bulk items on a book merge. Each half that named the merged-away book names
 * the kept one. Two rows of a user that now track the same pair are one: the more advanced stays.
 * A row whose ebook and audiobook are now the same book gives way to (or replaces) another row
 * tracking that book; alone and unfinished, it asks a person, as there is nothing left to link,
 * unless it already follows its read-along job.
 * Bulk items carry book ids in JSON only: those are rewritten.
 */
export async function mergeBookCompletionRows(tx: Tx, targetBookId: number, sourceBookId: number): Promise<void> {
  const k = targetBookId;
  const s = sourceBookId;
  await tx.execute(sql`
    update book_completions set
      ebook_book_id = case when ebook_book_id = ${s} then ${k} else ebook_book_id end,
      audiobook_book_id = case when audiobook_book_id = ${s} then ${k} else audiobook_book_id end,
      updated_at = now()
    where ebook_book_id = ${s} or audiobook_book_id = ${s}
  `);

  const result = await tx.execute(sql`
    select c.id, c.user_id, c.ebook_book_id, c.audiobook_book_id, c.state, c.updated_at,
      exists (
        select 1 from read_aloud_jobs j
        where j.id::text = c.read_along_job_id and j.book_id = ${k} and j.status in (${sql.join(
          READ_ALOUD_FOLLOWED_JOB_STATUSES.map((status) => sql`${status}`),
          sql`, `,
        )})
      ) as follows_job
    from book_completions c
    where c.user_id in (select user_id from book_completions where ebook_book_id = ${k} or audiobook_book_id = ${k})
      and (c.ebook_book_id = ${k} or c.audiobook_book_id = ${k})
    order by c.id
  `);
  const rows = (result as unknown as { rows: CompletionRow[] }).rows;

  const byPair = new Map<string, CompletionRow>();
  const kept: CompletionRow[] = [];
  for (const row of rows) {
    const key = `${row.user_id}:${row.ebook_book_id}:${row.audiobook_book_id}`;
    const other = byPair.get(key);
    if (!other) {
      byPair.set(key, row);
      continue;
    }
    const keeper = moreAdvanced(other, row);
    await dropFor(tx, keeper === other ? row.id : other.id, keeper.id);
    byPair.set(key, keeper);
  }
  kept.push(...byPair.values());

  for (const same of kept.filter((row) => row.ebook_book_id === k && row.audiobook_book_id === k)) {
    const others = kept.filter((row) => row.user_id === same.user_id && row.id !== same.id && row.ebook_book_id !== row.audiobook_book_id);
    if (others.length > 0) {
      const best = others.reduce((a, b) => moreAdvanced(a, b));
      const keeper = moreAdvanced(best, same);
      await dropFor(tx, keeper === best ? same.id : best.id, keeper.id);
      if (keeper === best) continue;
    }
    if (!BOOK_COMPLETION_TERMINAL_STATES.includes(same.state) && !(FOLLOWING_A_JOB.includes(same.state) && same.follows_job)) {
      await tx.execute(sql`update book_completions set state = 'attention', reason = 'EDITIONS_MERGED', updated_at = now() where id = ${same.id}`);
    }
  }

  await tx.execute(sql`
    update book_request_bulk_items set payload = jsonb_set(payload, '{targetBookId}', to_jsonb(${k}::int)), updated_at = now()
    where payload->>'targetBookId' = ${String(s)}
  `);
  await tx.execute(sql`
    update book_request_bulk_items set
      halves = (
        select coalesce(jsonb_agg(case when h.value->>'bookId' = ${String(s)} then jsonb_set(h.value, '{bookId}', to_jsonb(${k}::int)) else h.value end order by h.ord), '[]'::jsonb)
        from jsonb_array_elements(halves) with ordinality as h(value, ord)
      ),
      updated_at = now()
    where exists (select 1 from jsonb_array_elements(halves) e where e->>'bookId' = ${String(s)})
  `);
}
