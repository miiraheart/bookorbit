import { compareCfi } from '../../modules/position-converter/cfi.utils';
import type { Logger } from '@nestjs/common';
import type { RequestUser } from '../types/request-user';

export const PROGRESS_GUARD_EVENT = 'progress.guard';

// A resume rewinds a little and a page starts behind the sentence being narrated, so a step back
// this small is reading, whoever makes it.
const BACK_MOVE_TOLERANCE_PERCENT = 0.5;
const BACK_MOVE_TOLERANCE_SECONDS = 120;
const START_OVER_PERCENT = 1;

/**
 * Who is writing and what they had seen. `writtenBy` names the sign-in or API key; `seenAt` is the
 * newest server stamp of the position the client says it had loaded when it moved. Only the web
 * client sends one, so released apps can never claim to have seen a position they only fetched.
 */
export interface ProgressWriter {
  writtenBy: string | null;
  seenAt: Date | null;
}

export const UNKNOWN_WRITER: ProgressWriter = { writtenBy: null, seenAt: null };

export function progressWriterKey(user: Pick<RequestUser, 'credential' | 'sessionId'> | null | undefined): string | null {
  const credential = user?.credential;
  if (credential?.kind === 'api_key') return `api-key:${credential.keyId}`;
  if (credential?.kind === 'session') return `session:${credential.sessionId}`;
  return user?.sessionId != null ? `session:${user.sessionId}` : null;
}

export function progressWriterOf(user: Pick<RequestUser, 'credential' | 'sessionId'> | null | undefined, seenAt?: Date | null): ProgressWriter {
  return { writtenBy: progressWriterKey(user), seenAt: seenAt ?? null };
}

export function parseSeenAt(value: string | null | undefined): Date | null {
  const timestamp = value ? Date.parse(value) : NaN;
  return Number.isFinite(timestamp) ? new Date(timestamp) : null;
}

/** Percentage points a move back may cover and still count as reading on. */
export function backMoveTolerance(totalSeconds: number | null | undefined): number {
  if (typeof totalSeconds !== 'number' || !Number.isFinite(totalSeconds) || totalSeconds <= 0) return BACK_MOVE_TOLERANCE_PERCENT;
  return Math.max(BACK_MOVE_TOLERANCE_PERCENT, (BACK_MOVE_TOLERANCE_SECONDS / totalSeconds) * 100);
}

export interface StoredPosition {
  percentage: number | null;
  cfi?: string | null;
  writtenBy: string | null;
  /** When the stored position last moved, on the server's clock. */
  stamp: Date | null;
}

export interface IncomingPosition {
  percentage: number;
  cfi?: string | null;
  tolerance: number;
  /** How far the audio is, when it was heard: a book starts over there, even behind a foreword. */
  heardPercentage?: number;
}

/**
 * Whether a write moves a position back from a place its writer never reached or saw. A device
 * that resumes from an old local spot and plays sends fresh stamps, so time cannot tell it apart
 * from a reader turning back: only whether it had the newer position can. Moving forward always
 * lands, and so does a move back by the device that wrote the newer position or saw it.
 *
 * It judges only between two sign-ins it can name. A position saved before writers were recorded,
 * or moved by KOReader, a Kobo or an import, says nothing about who saw it, and those writers keep
 * their own freshness rules; the time checks alone decide there, as they did before.
 */
export function isStaleBackMove(stored: StoredPosition | null, incoming: IncomingPosition, writer: ProgressWriter): boolean {
  if (!stored || stored.percentage == null || stored.writtenBy === null || writer.writtenBy === null) return false;
  // Clients count percentages differently for the same page, so a text position the CFI places at
  // or past the stored one is not a move back, whatever its percentage.
  const order = incoming.cfi && stored.cfi ? compareCfi(incoming.cfi, stored.cfi) : null;
  if (order !== null && order >= 0) return false;
  if (incoming.percentage >= stored.percentage - incoming.tolerance) return false;
  if (writer.writtenBy === stored.writtenBy) return false;
  if (writer.seenAt && stored.stamp && writer.seenAt.getTime() >= stored.stamp.getTime()) return false;
  return true;
}

export function latestStamp(...stamps: (Date | null | undefined)[]): Date | null {
  const times = stamps.filter((stamp): stamp is Date => stamp instanceof Date).map((stamp) => stamp.getTime());
  return times.length > 0 ? new Date(Math.max(...times)) : null;
}

export interface GuardContext {
  userId: number;
  bookId: number;
  fileId?: number | null;
  half: 'audio' | 'text' | 'narration';
  route: string;
  startedAt: number;
  /** Whether the reader marked the book read, asked only when a write would start it over. */
  isMarkedRead?: () => Promise<boolean>;
}

/**
 * Going back to the start of a finished book is starting it over, which any device may do: no
 * stale spot sits at the very start of a book someone else finished.
 */
async function startsFinishedBookOver(stored: StoredPosition, incoming: IncomingPosition, context: GuardContext): Promise<boolean> {
  if ((incoming.heardPercentage ?? incoming.percentage) > START_OVER_PERCENT) return false;
  if ((stored.percentage ?? 0) >= 100) return true;
  return (await context.isMarkedRead?.()) ?? false;
}

/**
 * `isStaleBackMove`, unless the write starts a finished book over, logging the refusal so the
 * next case can be told apart from a bug.
 */
export async function refusesStaleBackMove(
  logger: Pick<Logger, 'log'>,
  stored: StoredPosition | null,
  incoming: IncomingPosition,
  writer: ProgressWriter,
  context: GuardContext,
): Promise<boolean> {
  if (!stored || !isStaleBackMove(stored, incoming, writer)) return false;
  if (await startsFinishedBookOver(stored, incoming, context)) return false;
  const fileId = context.fileId != null ? ` fileId=${context.fileId}` : '';
  logger.log(
    `[${PROGRESS_GUARD_EVENT}] [end] userId=${context.userId} bookId=${context.bookId}${fileId} half=${context.half} route=${context.route}` +
      ` storedPct=${round(stored.percentage)} incomingPct=${round(incoming.percentage)} writer=${writer.writtenBy ?? 'none'}` +
      ` storedWriter=${stored.writtenBy ?? 'none'} seen=${writer.seenAt ? 'yes' : 'no'} durationMs=${Date.now() - context.startedAt}` +
      ` outcome=superseded - stale backward progress write refused`,
  );
  return true;
}

export interface ReadingProgressRow {
  percentage: number;
  cfi: string | null;
  narrationPercentage: number | null;
  textWrittenBy: string | null;
  narrationWrittenBy: string | null;
  updatedAt: Date;
  textUpdatedAt: Date | null;
  narrationUpdatedAt: Date | null;
}

export function storedTextPosition(row: ReadingProgressRow): StoredPosition {
  return { percentage: row.percentage, cfi: row.cfi, writtenBy: row.textWrittenBy, stamp: latestStamp(row.updatedAt, row.textUpdatedAt) };
}

export function storedNarrationPosition(row: ReadingProgressRow): StoredPosition {
  return { percentage: row.narrationPercentage, writtenBy: row.narrationWrittenBy, stamp: latestStamp(row.updatedAt, row.narrationUpdatedAt) };
}

export function storedAudioPosition(row: { percentage: number; writtenBy: string | null; updatedAt: Date }): StoredPosition {
  return { percentage: row.percentage, writtenBy: row.writtenBy, stamp: row.updatedAt };
}

/** The row's stamps, for a write that must land only on the row as it was read. */
export function progressStampsOf(row: Pick<ReadingProgressRow, 'updatedAt' | 'textUpdatedAt' | 'narrationUpdatedAt'>) {
  return { updatedAt: row.updatedAt, textUpdatedAt: row.textUpdatedAt, narrationUpdatedAt: row.narrationUpdatedAt };
}

export function storedHalfPosition(row: ReadingProgressRow, half: 'text' | 'narration'): StoredPosition {
  return half === 'text' ? storedTextPosition(row) : storedNarrationPosition(row);
}

/** Whether a refused compare-and-set lost a race (the row moved) rather than a judgement. */
export function progressRowMoved(
  before: Pick<ReadingProgressRow, 'updatedAt' | 'textUpdatedAt' | 'narrationUpdatedAt'> | null,
  after: Pick<ReadingProgressRow, 'updatedAt' | 'textUpdatedAt' | 'narrationUpdatedAt'> | null,
): boolean {
  if (!before || !after) return before !== after;
  const time = (date: Date | null) => date?.getTime() ?? null;
  return (
    time(before.updatedAt) !== time(after.updatedAt) ||
    time(before.textUpdatedAt) !== time(after.textUpdatedAt) ||
    time(before.narrationUpdatedAt) !== time(after.narrationUpdatedAt)
  );
}

function round(value: number | null): string {
  return value == null ? 'none' : value.toFixed(2);
}
