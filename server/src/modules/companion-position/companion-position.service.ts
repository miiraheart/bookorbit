import { Injectable } from '@nestjs/common';
import type { CompanionCut, CompanionCutReason, CompanionJump, ReadingAttemptOrigin, ReadStatus } from '@bookorbit/types';

import type { CompanionPositionRow } from '../../db/schema';
import {
  CompanionPositionRepository,
  type CompanionFileProgress,
  type CompanionOverride,
  type CompanionReadStatus,
} from './companion-position.repository';
import { finishedAt, spineIndexOfCfi } from './reached';

const FINISHED: readonly ReadStatus[] = ['read', 'skimmed', 'rereading'];
const STARTED: readonly ReadStatus[] = ['reading', 'on_hold', 'abandoned'];
const ON_DEVICE: readonly ReadingAttemptOrigin[] = ['bookorbit', 'kobo', 'koreader'];
/** Reading logged per section skipped past the next one, below which a jump waits for her yes. */
export const SECONDS_PER_SECTION = 120;

export interface CompanionPlace {
  cut: CompanionCut;
  pendingJump: CompanionJump | null;
}

function finishedReason(origin: ReadingAttemptOrigin | null): CompanionCutReason {
  if (origin === 'manual') return 'marked-read';
  if (origin && ON_DEVICE.includes(origin)) return 'finished-on-device';
  return 'imported-read';
}

function overrideHolds(row: CompanionPositionRow | null, status: CompanionReadStatus | null): row is CompanionPositionRow & { overrideSetAt: Date } {
  if (!row?.overrideSetAt) return false;
  const finished = !!status && FINISHED.includes(status.status);
  return !(finished && status.finishedAt !== null && status.finishedAt > row.overrideSetAt);
}

/** The spine index her readers last left her at in a file: the text place, or the narration when it moved later. */
function placeOf(progress: CompanionFileProgress | null): number | null {
  if (!progress) return null;
  const text = progress.cfi ? spineIndexOfCfi(progress.cfi) : null;
  const narrated = progress.narrationSection !== null && progress.narrationUpdatedAt !== null;
  const narrationLater = narrated && (text === null || !progress.textUpdatedAt || progress.narrationUpdatedAt! > progress.textUpdatedAt);
  return narrationLater ? progress.narrationSection : text;
}

function sectionCut(s: number | null, reason: CompanionCutReason): CompanionCut {
  return s === null || s < 0 ? { kind: 'none', reason } : { kind: 'section', s, reason };
}

/**
 * How far one person's Constellations open in one book, failing closed. In order: where she said she
 * is, unless a read of the book finished on a later day; a finished status, which opens the whole
 * book with its reason; the exact place her readers saved for the guide's file (web, Kobo and KOReader
 * all keep it as a CFI; narration counts when it moved later), as the last story section finished
 * before it. That place only moves forward, and a jump of more than one section with little reading
 * logged since waits for her yes. A percentage alone opens nothing: it cannot say which chapter.
 */
@Injectable()
export class CompanionPositionService {
  constructor(private readonly repository: CompanionPositionRepository) {}

  /** `settle: false` only looks: nothing is confirmed or stored as pending. */
  async cutFor(userId: number, bookId: number, fileId: number | null, { settle = true } = {}): Promise<CompanionPlace> {
    const [status, row] = await Promise.all([this.repository.readStatus(userId, bookId), this.repository.position(userId, bookId)]);
    if (overrideHolds(row, status)) {
      const cut: CompanionCut =
        row.overrideS === null ? { kind: 'whole', reason: 'set-by-you' } : { kind: 'section', s: row.overrideS, reason: 'set-by-you' };
      return { cut, pendingJump: null };
    }
    if (status && FINISHED.includes(status.status)) return { cut: { kind: 'whole', reason: finishedReason(status.origin) }, pendingJump: null };
    const unknown: CompanionCutReason = status && STARTED.includes(status.status) ? 'position-unknown' : 'not-started';
    if (fileId === null) return { cut: { kind: 'none', reason: unknown }, pendingJump: null };

    const [progress, story] = await Promise.all([this.repository.progress(userId, fileId), this.repository.storySections(fileId)]);
    const at = placeOf(progress);
    if (at === null || story.length === 0) {
      const reason = progress && progress.percentage > 0 && story.length > 0 ? 'percentage-only' : unknown;
      return { cut: { kind: 'none', reason }, pendingJump: null };
    }
    return await this.advance(userId, bookId, fileId, row, finishedAt(at, story), story, settle);
  }

  async setOverride(userId: number, bookId: number, override: CompanionOverride): Promise<void> {
    await this.repository.setOverride(userId, bookId, override);
  }

  async clearOverride(userId: number, bookId: number): Promise<void> {
    await this.repository.clearOverride(userId, bookId);
  }

  /** Her answer to a jump the bar asked about. Nothing happens when none waits. */
  async answerJump(userId: number, bookId: number, accept: boolean): Promise<void> {
    const pending = (await this.repository.position(userId, bookId))?.pendingJumpS ?? null;
    if (pending === null) return;
    if (accept) await this.repository.confirm(userId, bookId, pending);
    else await this.repository.refusePending(userId, bookId, pending);
  }

  private async advance(
    userId: number,
    bookId: number,
    fileId: number,
    row: CompanionPositionRow | null,
    reached: number,
    story: readonly number[],
    settle: boolean,
  ): Promise<CompanionPlace> {
    const confirmed = row?.confirmedS ?? null;
    const held: CompanionPlace = { cut: sectionCut(confirmed, 'reader-position'), pendingJump: null };
    if (confirmed !== null && reached <= confirmed) return held;
    const from = confirmed === null ? -1 : story.indexOf(confirmed);
    const to = story.indexOf(reached);
    const skipped = to - from - 1;
    const covered = skipped <= 0 || (await this.repository.readingSeconds(userId, fileId, row?.confirmedAt ?? null)) >= SECONDS_PER_SECTION * skipped;
    if (covered) {
      if (settle && reached >= 0) await this.repository.confirm(userId, bookId, reached);
      return { cut: sectionCut(reached, 'reader-position'), pendingJump: null };
    }
    if (row?.refusedJumpS === reached) return held;
    if (settle && row?.pendingJumpS !== reached) await this.repository.setPending(userId, bookId, reached);
    return { ...held, pendingJump: { s: reached, number: to + 1 } };
  }
}
