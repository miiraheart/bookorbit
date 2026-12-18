import { ConflictException, Injectable } from '@nestjs/common';
import type { CompanionCut, CompanionCutReason, CompanionJump, ReadingAttemptOrigin, ReadStatus } from '@bookorbit/types';

import type { CompanionPositionRow } from '../../db/schema';
import {
  CompanionPositionRepository,
  type CompanionFileProgress,
  type CompanionFileText,
  type CompanionOverride,
  type CompanionReadStatus,
} from './companion-position.repository';
import { finishedAt, spineIndexOfCfi } from './reached';

const FINISHED: readonly ReadStatus[] = ['read', 'skimmed', 'rereading'];
const STARTED: readonly ReadStatus[] = ['reading', 'on_hold', 'abandoned'];
const ON_DEVICE: readonly ReadingAttemptOrigin[] = ['bookorbit', 'kobo', 'koreader'];
/**
 * The fastest a reader goes through text, in characters a second (about 700 words a minute). A jump
 * past sections she had less reading time than this for waits for her yes.
 */
export const READING_CHARS_PER_SECOND = 60;

export interface CompanionPlace {
  cut: CompanionCut;
  pendingJump: CompanionJump | null;
}

function finishedReason(origin: ReadingAttemptOrigin | null): CompanionCutReason {
  if (origin === 'manual') return 'marked-read';
  if (origin && ON_DEVICE.includes(origin)) return 'finished-on-device';
  return 'imported-read';
}

/**
 * Where she said she is holds until she marks the book read herself, the book not being finished as
 * she said it. A finish her reader marked never replaces it (chosen as recommended; the owner may
 * overrule). The status is compared, never a time: an edit to a read rewrites the status row's time.
 */
function overrideHolds(row: CompanionPositionRow | null, status: CompanionReadStatus | null): row is CompanionPositionRow & { overrideSetAt: Date } {
  if (!row?.overrideSetAt) return false;
  const finished = !!status && FINISHED.includes(status.status);
  const finishedWhenSet = row.overrideStatus !== null && FINISHED.includes(row.overrideStatus);
  return !(finished && status.origin === 'manual' && !finishedWhenSet);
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
 * How far one person's Constellations open in one book, failing closed. The place is kept per text: a
 * row written for another text of the book counts for nothing. In order: where she said she is, unless
 * she marked the book read herself after saying it; a finished status, which opens the whole book with its
 * reason; the exact place her readers saved for the guide's file (web, Kobo and KOReader all keep it as
 * a CFI; narration counts when it moved later), as the last story section finished before it. That
 * place only moves forward. It moves by itself one section at a time, or further when the reading
 * logged since the last confirmed place could have covered the sections skipped; otherwise, the first
 * time, or from the back matter, it waits for her yes. A percentage alone opens nothing.
 */
@Injectable()
export class CompanionPositionService {
  constructor(private readonly repository: CompanionPositionRepository) {}

  /** `settle: false` only looks: nothing is confirmed or stored as pending. */
  async cutFor(userId: number, bookId: number, fileId: number | null, { settle = true } = {}): Promise<CompanionPlace> {
    const [status, stored, text] = await Promise.all([
      this.repository.readStatus(userId, bookId),
      this.repository.position(userId, bookId),
      fileId === null ? Promise.resolve(null) : this.repository.fileText(fileId),
    ]);
    const row = stored && text && stored.textKey === text.textKey ? stored : null;
    if (overrideHolds(row, status)) {
      const cut: CompanionCut =
        row.overrideS === null ? { kind: 'whole', reason: 'set-by-you' } : { kind: 'section', s: row.overrideS, reason: 'set-by-you' };
      return { cut, pendingJump: null };
    }
    if (status && FINISHED.includes(status.status)) return { cut: { kind: 'whole', reason: finishedReason(status.origin) }, pendingJump: null };
    const unknown: CompanionCutReason = status && STARTED.includes(status.status) ? 'position-unknown' : 'not-started';
    if (fileId === null || !text || text.story.length === 0) return { cut: { kind: 'none', reason: unknown }, pendingJump: null };

    const progress = await this.repository.progress(userId, fileId);
    const at = placeOf(progress);
    if (at === null) return { cut: { kind: 'none', reason: progress && progress.percentage > 0 ? 'percentage-only' : unknown }, pendingJump: null };
    return await this.advance(userId, bookId, fileId, text, row, at, settle);
  }

  async setOverride(userId: number, bookId: number, textKey: string, override: CompanionOverride): Promise<void> {
    const status = await this.repository.readStatus(userId, bookId);
    await this.repository.setOverride(userId, bookId, textKey, override, status?.status ?? null);
  }

  async clearOverride(userId: number, bookId: number): Promise<void> {
    await this.repository.clearOverride(userId, bookId);
  }

  /**
   * Her answer to the jump the bar showed her. `s` is that jump: when it is no longer the one waiting
   * (her reader moved again), nothing changes and she is asked again with the current one.
   */
  async answerJump(userId: number, bookId: number, textKey: string, s: number, accept: boolean): Promise<void> {
    const row = await this.repository.position(userId, bookId);
    if (!row || row.textKey !== textKey || row.pendingJumpS !== s) throw new ConflictException('The jump changed');
    if (accept) await this.repository.confirm(userId, bookId, textKey, s);
    else await this.repository.refusePending(userId, bookId, textKey, s);
  }

  private async advance(
    userId: number,
    bookId: number,
    fileId: number,
    text: CompanionFileText,
    row: CompanionPositionRow | null,
    at: number,
    settle: boolean,
  ): Promise<CompanionPlace> {
    const story = text.story.map((section) => section.s);
    const reached = finishedAt(at, story);
    const confirmed = row?.confirmedS ?? null;
    const held: CompanionPlace = { cut: sectionCut(confirmed, 'reader-position'), pendingJump: null };
    if (reached < 0) return held;
    if (confirmed !== null && reached <= confirmed) {
      if (settle && row?.pendingJumpS !== null && row?.pendingJumpS !== undefined)
        await this.repository.setPending(userId, bookId, text.textKey, null);
      return held;
    }
    const from = confirmed === null ? -1 : story.indexOf(confirmed);
    const to = story.indexOf(reached);
    const skipped = text.story.slice(from + 1, to);
    const backMatter = at > story[story.length - 1];
    let covered = skipped.length === 0 && !backMatter;
    if (!covered && !backMatter && confirmed !== null) {
      const needed = skipped.reduce((sum, section) => sum + section.chars, 0) / READING_CHARS_PER_SECOND;
      covered = (await this.repository.readingSeconds(userId, fileId, row?.confirmedAt ?? null)) >= needed;
    }
    if (covered) {
      if (settle && reached >= 0) await this.repository.confirm(userId, bookId, text.textKey, reached);
      return { cut: sectionCut(reached, 'reader-position'), pendingJump: null };
    }
    if (row?.refusedJumpS === reached) return held;
    if (settle && row?.pendingJumpS !== reached) await this.repository.setPending(userId, bookId, text.textKey, reached);
    return { ...held, pendingJump: { s: reached, number: to + 1 } };
  }
}
