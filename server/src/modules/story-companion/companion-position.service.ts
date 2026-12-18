import { Injectable } from '@nestjs/common';
import type { CompanionCut, CompanionCutReason, ReadingAttemptOrigin, ReadStatus } from '@bookorbit/types';

import { StoryCompanionRepository } from './story-companion.repository';

const FINISHED: readonly ReadStatus[] = ['read', 'skimmed', 'rereading'];
const STARTED: readonly ReadStatus[] = ['reading', 'on_hold', 'abandoned'];
const ON_DEVICE: readonly ReadingAttemptOrigin[] = ['bookorbit', 'kobo', 'koreader'];

function finishedReason(origin: ReadingAttemptOrigin | null): CompanionCutReason {
  if (origin === 'manual') return 'marked-read';
  if (origin && ON_DEVICE.includes(origin)) return 'finished-on-device';
  return 'imported-read';
}

/**
 * How far one person's Constellations open in one book. The one place that decides it: where she
 * said she is, unless she marked the book read herself since, the book not being finished as she said
 * it (a finish her reader marked never replaces it: chosen as recommended, the owner may overrule); then a finished status, which opens
 * the whole book with its reason; otherwise nothing. It fails closed.
 */
@Injectable()
export class CompanionPositionService {
  constructor(private readonly repository: StoryCompanionRepository) {}

  /** `textKey` is the text of the guide being cut; a place set against another text counts for nothing. */
  async cutFor(userId: number, bookId: number, textKey: string | null): Promise<CompanionCut> {
    const [status, position] = await Promise.all([this.repository.readStatus(userId, bookId), this.repository.position(userId, bookId)]);
    const finished = !!status && FINISHED.includes(status.status);
    const markedSince = (before: ReadStatus | null) => finished && status.origin === 'manual' && !(before && FINISHED.includes(before));
    if (position && position.textKey === textKey && !markedSince(position.overrideStatus)) {
      return position.overrideWhole || position.overrideS === null
        ? { kind: 'whole', reason: 'set-by-you' }
        : { kind: 'section', s: position.overrideS, reason: 'set-by-you' };
    }
    if (finished) return { kind: 'whole', reason: finishedReason(status.origin) };
    return { kind: 'none', reason: status && STARTED.includes(status.status) ? 'position-unknown' : 'not-started' };
  }
}
