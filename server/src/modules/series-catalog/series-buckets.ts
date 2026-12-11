import type { MySeriesBucket, SeriesProgress, SeriesVolumeRow } from '@bookorbit/types';

import { countsTowardComplete } from './series-state';

const DAY_MS = 24 * 60 * 60_000;

export interface BucketInput {
  rows: SeriesVolumeRow[];
  progress: SeriesProgress;
  next: SeriesVolumeRow | null;
  isCompleted: boolean | null;
  lastActivityAt: Date | null;
  now: Date;
  stalledDays: number;
}

function owns(row: SeriesVolumeRow): boolean {
  return ['owned', 'covered'].includes(row.ebook.state) || ['owned', 'covered'].includes(row.audiobook.state);
}

function released(row: SeriesVolumeRow): boolean {
  return [row.ebook.state, row.audiobook.state].some((state) => !['dated', 'announced'].includes(state));
}

/**
 * The one bucket a series goes in, first match wins:
 * - finished: everything read and nothing more to come (ended, or nothing dated or announced);
 * - caught up: everything out is read and the next one is dated or announced;
 * - not started: nothing read yet and the first book to read is on the shelf;
 * - stalled: something read, unread books on the shelf, nothing read in the series for a while;
 * - up next, owned: the next book is on the shelf;
 * - up next, missing: the next book is out but not owned.
 */
export function bucketOf(input: BucketInput): MySeriesBucket {
  const { next, rows } = input;
  if (!next) return 'finished';
  if (!released(next)) {
    const anyUnreadOut = rows.some((row) => countsTowardComplete(row) && row.read !== 'read' && released(row));
    if (!anyUnreadOut) return input.isCompleted ? 'finished' : 'caughtUp';
  }
  if (input.progress.read === 0 && next.read !== 'reading') return owns(next) ? 'notStarted' : 'upNextMissing';
  const unreadOwned = rows.some((row) => countsTowardComplete(row) && row.read !== 'read' && owns(row));
  const idle = !input.lastActivityAt || input.now.getTime() - input.lastActivityAt.getTime() > input.stalledDays * DAY_MS;
  if (unreadOwned && idle && next.read !== 'reading') return 'stalled';
  return owns(next) ? 'upNextOwned' : 'upNextMissing';
}
