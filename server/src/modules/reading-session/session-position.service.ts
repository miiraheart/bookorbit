import { Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { ContinueFromSessionResponse } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { BookService } from '../book/book.service';
import { ChosenPositionService } from '../book/chosen-position.service';
import { ReadingSessionRepository } from './reading-session.repository';

const CONTINUE_EVENT = 'book.reading_session.continue';

/** Moves a book to the position one of its reading sessions ended at. */
@Injectable()
export class SessionPositionService {
  private readonly logger = new Logger(SessionPositionService.name);

  constructor(
    private readonly repo: ReadingSessionRepository,
    private readonly bookService: BookService,
    private readonly chosenPosition: ChosenPositionService,
  ) {}

  async continueFrom(bookId: number, sessionId: number, user: RequestUser): Promise<ContinueFromSessionResponse> {
    const startedAt = Date.now();
    const ids = `bookId=${bookId} sessionId=${sessionId} userId=${user.id}`;
    this.logger.log(`[${CONTINUE_EVENT}] [start] ${ids} - continue from reading session started`);
    try {
      await this.bookService.verifyBookAccess(bookId, user);
      const session = await this.repo.findSessionPosition(user.id, bookId, sessionId);
      if (!session) throw new NotFoundException('Reading session not found');
      if (session.endProgress === null) throw new UnprocessableEntityException('This reading session has no end position');

      const placed = await this.chosenPosition.place(bookId, { ...session, percentage: session.endProgress }, user);
      await this.chosenPosition.save(bookId, placed, user);
      await this.chosenPosition.announce(bookId, placed, user);
      const { left } = placed.places;
      this.logger.log(
        `[${CONTINUE_EVENT}] [end] ${ids} durationMs=${Date.now() - startedAt} fileId=${placed.fileId} percentage=${placed.percentage} moved=${
          placed.moved.join(',') || 'none'
        } left=${left.join(',') || 'none'} - continue from reading session completed`,
      );
      return { fileId: placed.fileId, format: placed.format, percentage: placed.percentage, moved: placed.moved, left };
    } catch (error) {
      this.logFail(CONTINUE_EVENT, ids, startedAt, error);
      throw error;
    }
  }

  private logFail(event: string, ids: string, startedAt: number, error: unknown): void {
    const errorClass = error instanceof Error ? error.constructor.name : 'UnknownError';
    const message = sanitizeLogValue(error instanceof Error ? error.message : 'unknown error');
    this.logger.warn(
      `[${event}] [fail] ${ids} durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="${message}" - position not moved`,
    );
  }
}
