import { and, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import type { JobStatus } from '@bookorbit/types';

import { bookCompletions } from '../../db/schema';
import type { CompletionRow } from './book-completion.repository';

/** States the advancing pass works on by itself. */
export const COMPLETION_RUNNING_STATES = ['waiting', 'linking', 'pairing', 'building'] as const;
/** How long a "complete" that needs a person is retried by itself; past it, it reads as failed. */
export const COMPLETION_ATTENTION_DAYS = 30;
const ATTENTION_MS = COMPLETION_ATTENTION_DAYS * 24 * 60 * 60 * 1000;

const ATTENTION_FRESH = sql`${bookCompletions.createdAt} > now() - make_interval(days => ${COMPLETION_ATTENTION_DAYS})`;

export const COMPLETION_RUNNING: SQL = inArray(bookCompletions.state, [...COMPLETION_RUNNING_STATES]);
/** A read-along waiting for review, or a stop a person can fix while the pass still looks at it. */
export const COMPLETION_NEEDS_YOU: SQL = or(eq(bookCompletions.state, 'review'), and(eq(bookCompletions.state, 'attention'), ATTENTION_FRESH))!;
/** Given up: failed, expired, or a stop nobody fixed within the month. */
export const COMPLETION_STOPPED: SQL = or(
  eq(bookCompletions.state, 'failed'),
  and(eq(bookCompletions.state, 'attention'), sql`not (${ATTENTION_FRESH})`),
)!;

/** When a "complete" last changed state for the Jobs area: a stop nobody fixed turned failed at day 30, whatever wrote it last. */
export const COMPLETION_CHANGED_AT: SQL = sql`case when ${bookCompletions.state} = 'attention' and not (${ATTENTION_FRESH}) then ${bookCompletions.createdAt} + make_interval(days => ${COMPLETION_ATTENTION_DAYS}) else ${bookCompletions.updatedAt} end`;

export function completionChangedAt(row: Pick<CompletionRow, 'state' | 'createdAt' | 'updatedAt'>, now: number): Date {
  return row.state === 'attention' && completionJobStatus(row, now) === 'failed' ? new Date(row.createdAt.getTime() + ATTENTION_MS) : row.updatedAt;
}

/** The same rules as the SQL above, for one row. */
export function completionJobStatus(row: Pick<CompletionRow, 'state' | 'createdAt'>, now: number): JobStatus {
  if ((COMPLETION_RUNNING_STATES as readonly string[]).includes(row.state)) return 'running';
  if (row.state === 'ready') return 'completed';
  if (row.state === 'cancelled') return 'cancelled';
  if (row.state === 'review') return 'needs-you';
  if (row.state === 'attention' && now - row.createdAt.getTime() < ATTENTION_MS) return 'needs-you';
  return 'failed';
}
