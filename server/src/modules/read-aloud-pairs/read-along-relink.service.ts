import { ConflictException, Injectable, Logger } from '@nestjs/common';
import type { RelinkAcceptResponse, RelinkDecisionRequest } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { BookService } from '../book/book.service';
import { ReadAlongMatchIndex } from './read-aloud-match-index';
import { ReadAloudMatchIndexRepository } from './read-aloud-match-index.repository';
import { ReadAlongPairBuildService } from './read-along-pair-build.service';
import { setReadAlongPair, toReadAlongPair, undismissReadAlongCandidate, type ReadAlongPairEntry } from './read-aloud-pairs-store';
import { ReadAloudPairsRepository } from './read-aloud-pairs.repository';
import { ReadAlongRelinkProposalsRepository } from './read-along-relink-proposals.repository';

const CHANGED = 'This proposed move changed since the page was loaded. Reload the read-along page.';

function errorDetails(error: unknown): string {
  return `errorClass=${error instanceof Error ? error.name : 'unknown'} error="${sanitizeLogValue((error instanceof Error ? error.message : String(error)).slice(0, 200))}"`;
}

/**
 * A person's answer to a proposed move of a read-along pair. Accepting moves the pair to the
 * proposed ebook record and file, checked again under the pair lock; dismissing keeps the pair
 * where it is, needing attention, and the index job does not propose that move again.
 */
@Injectable()
export class ReadAlongRelinkService {
  private readonly logger = new Logger(ReadAlongRelinkService.name);

  constructor(
    private readonly pairs: ReadAloudPairsRepository,
    private readonly proposals: ReadAlongRelinkProposalsRepository,
    private readonly index: ReadAlongMatchIndex,
    private readonly books: BookService,
    private readonly files: ReadAloudMatchIndexRepository,
    private readonly builds: ReadAlongPairBuildService,
  ) {}

  async accept(bookId: number, dto: RelinkDecisionRequest, user: RequestUser): Promise<RelinkAcceptResponse> {
    const startedAt = Date.now();
    await this.verifyAccess(bookId, dto.toEbookBookId, user);
    this.logger.log(
      `[read_along.relink_accept] [start] bookId=${bookId} toEbookBookId=${dto.toEbookBookId} userId=${user.id} - accepting a proposed pair move`,
    );
    try {
      const { entry, from } = await this.pairs.update(async (store, tx) => {
        const [proposal] = await this.proposals.findFor([bookId], tx);
        const current = store.pairs[String(bookId)];
        if (!proposal || proposal.status !== 'pending' || proposal.toEbookBookId !== dto.toEbookBookId || !current)
          throw new ConflictException(CHANGED);
        if (current.ebookBookId !== proposal.fromEbookBookId || current.ebookFileId !== proposal.fromEbookFileId)
          throw new ConflictException(CHANGED);
        const inspection = (await this.pairs.inspectPairs([[bookId, current]], tx)).get(bookId);
        if (inspection?.kind !== 'relink' || inspection.file.id !== proposal.toEbookFileId || inspection.file.bookId !== proposal.toEbookBookId) {
          throw new ConflictException(CHANGED);
        }
        // After a merge the paired record is gone; otherwise it is still there and the person must be able to open it too.
        if (inspection.reason !== 'merged') await this.books.verifyBookAccess(proposal.fromEbookBookId, user);
        const next: ReadAlongPairEntry = {
          ...current,
          ebookBookId: proposal.toEbookBookId,
          ebookFileId: proposal.toEbookFileId,
          source: 'manual',
          pairedBy: user.id,
          pairedAt: new Date().toISOString(),
        };
        setReadAlongPair(store, bookId, next);
        undismissReadAlongCandidate(store, bookId, proposal.toEbookBookId);
        await this.proposals.deleteFor([bookId], tx);
        return { entry: next, from: current };
      }, user.id);
      this.index.invalidate();
      const outputs = await this.files.findReadAlongOutputs([bookId]);
      if (outputs.length === 0) {
        await this.builds.buildIfAutomatic({ audiobookBookId: bookId, ebookBookId: entry.ebookBookId, ebookFileId: entry.ebookFileId }, user);
      }
      this.logger.log(
        `[read_along.relink_accept] [end] bookId=${bookId} fromEbookBookId=${from.ebookBookId} fromEbookFileId=${from.ebookFileId} toEbookBookId=${entry.ebookBookId} toEbookFileId=${entry.ebookFileId} userId=${user.id} durationMs=${Date.now() - startedAt} - pair moved to the proposed ebook record`,
      );
      return { pair: toReadAlongPair(bookId, entry) };
    } catch (error) {
      this.logger.warn(
        `[read_along.relink_accept] [fail] bookId=${bookId} toEbookBookId=${dto.toEbookBookId} userId=${user.id} durationMs=${Date.now() - startedAt} ${errorDetails(error)} - proposed pair move not accepted`,
      );
      throw error;
    }
  }

  async dismiss(bookId: number, dto: RelinkDecisionRequest, user: RequestUser): Promise<void> {
    const startedAt = Date.now();
    await this.verifyAccess(bookId, dto.toEbookBookId, user);
    try {
      await this.pairs.update(async (_store, tx) => {
        const [proposal] = await this.proposals.findFor([bookId], tx);
        if (!proposal || proposal.status !== 'pending' || proposal.toEbookBookId !== dto.toEbookBookId) throw new ConflictException(CHANGED);
        await this.proposals.dismiss(bookId, user.id, tx);
      });
      this.logger.log(
        `[read_along.relink_dismiss] [end] bookId=${bookId} toEbookBookId=${dto.toEbookBookId} userId=${user.id} durationMs=${Date.now() - startedAt} - proposed pair move dismissed, pair left as it is`,
      );
    } catch (error) {
      this.logger.warn(
        `[read_along.relink_dismiss] [fail] bookId=${bookId} toEbookBookId=${dto.toEbookBookId} userId=${user.id} durationMs=${Date.now() - startedAt} ${errorDetails(error)} - proposed pair move not dismissed`,
      );
      throw error;
    }
  }

  /** Editing the audiobook's library, as for any pair change, and opening the proposed ebook; checked before the proposal is read, so a refusal says nothing about it. */
  private async verifyAccess(bookId: number, toEbookBookId: number, user: RequestUser): Promise<void> {
    await this.books.verifyBookAccess(bookId, user, 'editor');
    await this.books.verifyBookAccess(toEbookBookId, user);
  }
}
