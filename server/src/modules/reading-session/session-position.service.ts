import { ConflictException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { isAudioFormat, type ContinueFromSessionResponse, type SessionDeletionPreview } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { BookService } from '../book/book.service';
import { ChosenPositionService, type PlacedPosition } from '../book/chosen-position.service';
import { ReadingSessionRepository, type LatestSessionPosition } from './reading-session.repository';
import { ReadingSessionService } from './reading-session.service';

const CONTINUE_EVENT = 'book.reading_session.continue';
const RESTORE_EVENT = 'book.reading_session.delete_and_restore';
// How far back to look for a session the book can go back to, past ones that ended in no openable file.
const PREVIOUS_SESSIONS = 25;

/** Moves a book to the position one of its reading sessions ended at. */
@Injectable()
export class SessionPositionService {
  private readonly logger = new Logger(SessionPositionService.name);

  constructor(
    private readonly repo: ReadingSessionRepository,
    private readonly bookService: BookService,
    private readonly chosenPosition: ChosenPositionService,
    private readonly sessions: ReadingSessionService,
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
      this.logEnd(CONTINUE_EVENT, ids, startedAt, placed, 'continue from reading session completed');
      return this.toResponse(placed);
    } catch (error) {
      this.logFail(CONTINUE_EVENT, ids, startedAt, error);
      throw error;
    }
  }

  /** What deleting a session would mean for the book's position, for the reader to decide on. */
  async previewDeletion(bookId: number, sessionId: number, user: RequestUser): Promise<SessionDeletionPreview> {
    await this.bookService.verifyBookAccess(bookId, user);
    if (!(await this.repo.findSessionPosition(user.id, bookId, sessionId))) throw new NotFoundException('Reading session not found');
    const { holdsPosition, previous } = await this.positionAfterDeleting(bookId, sessionId, user);
    return {
      holdsPosition,
      previous: previous && { sessionId: previous.id, endProgress: previous.endProgress, endedAt: previous.endedAt.toISOString() },
    };
  }

  /** Deletes the session the book's position came from and goes back to the one before, or does neither. */
  async deleteAndRestore(bookId: number, sessionId: number, user: RequestUser): Promise<ContinueFromSessionResponse> {
    const startedAt = Date.now();
    const ids = `bookId=${bookId} sessionId=${sessionId} userId=${user.id}`;
    this.logger.log(`[${RESTORE_EVENT}] [start] ${ids} - delete reading session and restore position started`);
    try {
      await this.bookService.verifyBookAccess(bookId, user);
      const expected = await this.chosenPosition.storedStamps(bookId, user);
      const { holdsPosition, previous } = await this.positionAfterDeleting(bookId, sessionId, user);
      if (!holdsPosition || !previous) throw new ConflictException('The position of this book no longer comes from that session');

      const placed = await this.chosenPosition.place(bookId, { ...previous, percentage: previous.endProgress }, user);
      await this.sessions.deleteSessionByBook(bookId, sessionId, user, (tx) => this.chosenPosition.save(bookId, placed, user, { tx, expected }));
      await this.chosenPosition.announce(bookId, placed, user);
      this.logEnd(RESTORE_EVENT, ids, startedAt, placed, 'reading session deleted and position restored');
      return this.toResponse(placed);
    } catch (error) {
      this.logFail(RESTORE_EVENT, ids, startedAt, error);
      throw error;
    }
  }

  /**
   * A position is not linked to the session that left it. It is taken to be this session's when
   * no later session ended anywhere and the book is still where this one ended.
   */
  private async positionAfterDeleting(
    bookId: number,
    sessionId: number,
    user: RequestUser,
  ): Promise<{ holdsPosition: boolean; previous: LatestSessionPosition | null }> {
    const [latest, ...earlier] = await this.repo.findLatestSessionPositions(user.id, bookId, PREVIOUS_SESSIONS);
    if (latest?.id !== sessionId) return { holdsPosition: false, previous: null };
    if (!(await this.chosenPosition.isCurrent(bookId, { ...latest, percentage: latest.endProgress }, user))) {
      return { holdsPosition: false, previous: null };
    }
    return { holdsPosition: true, previous: await this.sessionBefore(bookId, latest, earlier, user) };
  }

  /** Text and audio kept apart are two positions: going back in one must not touch the other. */
  private async sessionBefore(
    bookId: number,
    deleted: LatestSessionPosition,
    earlier: LatestSessionPosition[],
    user: RequestUser,
  ): Promise<LatestSessionPosition | null> {
    const together = await this.chosenPosition.movesTogether(bookId, user);
    const isAudio = (session: LatestSessionPosition) => session.format !== null && isAudioFormat(session.format);
    const sharesPosition = (session: LatestSessionPosition) =>
      together || (isAudio(deleted) ? isAudio(session) : session.bookFileId === deleted.bookFileId);
    for (const session of earlier) {
      if (!sharesPosition(session)) continue;
      if (await this.chosenPosition.canPlace(bookId, { ...session, percentage: session.endProgress })) return session;
    }
    return null;
  }

  private toResponse(placed: PlacedPosition): ContinueFromSessionResponse {
    const { fileId, format, percentage, moved, places } = placed;
    return { fileId, format, percentage, moved, left: places.left };
  }

  private logEnd(event: string, ids: string, startedAt: number, placed: PlacedPosition, message: string): void {
    this.logger.log(
      `[${event}] [end] ${ids} durationMs=${Date.now() - startedAt} fileId=${placed.fileId} percentage=${placed.percentage} moved=${
        placed.moved.join(',') || 'none'
      } left=${placed.places.left.join(',') || 'none'} - ${message}`,
    );
  }

  private logFail(event: string, ids: string, startedAt: number, error: unknown): void {
    const errorClass = error instanceof Error ? error.constructor.name : 'UnknownError';
    const message = sanitizeLogValue(error instanceof Error ? error.message : 'unknown error');
    this.logger.warn(
      `[${event}] [fail] ${ids} durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="${message}" - position not moved`,
    );
  }
}
