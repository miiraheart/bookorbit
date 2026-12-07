import { BadRequestException, Injectable, Logger } from '@nestjs/common';

import { NEXT_UP_COLLECTION_ICON, NEXT_UP_COLLECTION_NAME, type NextUpPosition, type NextUpState } from '@bookorbit/types';
import { BookChangesService } from '../../common/book-changes/book-changes.service';
import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { BookService } from '../book/book.service';
import type { CollectionBooksDto } from './dto/collection-books.dto';
import { NEXT_UP_MAX_ENTRIES, NextUpRepository, type NextUpEntry } from './next-up.repository';

const NEXT_UP_FULL_MESSAGE = `Next Up holds at most ${NEXT_UP_MAX_ENTRIES} books`;

/** One entry per work, in queue order: other clients can add a second edition of a queued work. */
function firstPerWork(entries: NextUpEntry[]): NextUpEntry[] {
  const seen = new Set<string>();
  return entries.filter((entry) => {
    if (seen.has(entry.workKey)) return false;
    seen.add(entry.workKey);
    return true;
  });
}

@Injectable()
export class NextUpService {
  private readonly logger = new Logger(NextUpService.name);

  constructor(
    private readonly repo: NextUpRepository,
    private readonly bookService: BookService,
    private readonly bookChanges: BookChangesService,
  ) {}

  /**
   * The user's queue collection. The stored id wins while the user still owns it, so a rename keeps
   * the queue. A deleted queue falls back to an owned collection named "Next Up", and only a write
   * creates a new one.
   */
  private async resolveCollectionId(userId: number, create: boolean): Promise<number | null> {
    const storedId = await this.repo.findStoredCollectionId(userId);
    if (storedId !== null && (await this.repo.isOwnedCollection(userId, storedId))) return storedId;

    let collectionId = await this.repo.findOwnedCollectionIdByName(userId, NEXT_UP_COLLECTION_NAME);
    if (collectionId === null && create) {
      collectionId =
        (await this.repo.insertCollection(userId, NEXT_UP_COLLECTION_NAME, NEXT_UP_COLLECTION_ICON)) ??
        (await this.repo.findOwnedCollectionIdByName(userId, NEXT_UP_COLLECTION_NAME));
    }
    if (collectionId !== null && collectionId !== storedId) await this.repo.storeCollectionId(userId, collectionId);
    return collectionId;
  }

  private async buildState(collectionId: number | null): Promise<NextUpState> {
    if (collectionId === null) return { collectionId: null, bookIds: [], memberBookIds: [] };
    const [entries, memberBookIds] = await Promise.all([this.repo.findEntries(collectionId), this.repo.findMemberBookIds(collectionId)]);
    return { collectionId, bookIds: firstPerWork(entries).map((entry) => entry.bookId), memberBookIds };
  }

  async getState(user: RequestUser): Promise<NextUpState> {
    return this.buildState(await this.resolveCollectionId(user.id, false));
  }

  async addBooks(dto: CollectionBooksDto, position: NextUpPosition, user: RequestUser): Promise<NextUpState> {
    const event = 'next_up.add_books';
    const startedAt = Date.now();
    this.logger.log(`[${event}] [start] userId=${user.id} position=${position} requestedCount=${dto.bookIds?.length ?? 0} - add to next up started`);
    try {
      const requestedIds = [...new Set(await this.bookService.resolveSelectionToIds(dto, user))];
      if (requestedIds.length > NEXT_UP_MAX_ENTRIES) throw new BadRequestException(NEXT_UP_FULL_MESSAGE);
      const collectionId = (await this.resolveCollectionId(user.id, true))!;
      const [entries, workKeys] = await Promise.all([this.repo.findEntries(collectionId), this.repo.findWorkKeys(requestedIds)]);
      const queuedByWork = new Map(firstPerWork(entries).map((entry) => [entry.workKey, entry.bookId]));

      const seenWorks = new Set<string>();
      const works: { bookId: number; queuedBookId: number | undefined }[] = [];
      for (const bookId of requestedIds) {
        const workKey = workKeys.get(bookId) ?? `b${bookId}`;
        if (seenWorks.has(workKey)) continue;
        seenWorks.add(workKey);
        works.push({ bookId, queuedBookId: queuedByWork.get(workKey) });
      }

      const newWorks = works.filter((work) => work.queuedBookId === undefined).length;
      if (queuedByWork.size + newWorks > NEXT_UP_MAX_ENTRIES) throw new BadRequestException(NEXT_UP_FULL_MESSAGE);

      if (position === 'next') {
        const top = entries.length > 0 ? Math.min(...entries.map((entry) => entry.position)) : 1;
        await this.repo.placeBooks(
          collectionId,
          works.map((work, index) => ({ bookId: work.queuedBookId ?? work.bookId, position: top - works.length + index })),
        );
      } else {
        await this.repo.appendBooks(
          collectionId,
          works.filter((work) => work.queuedBookId === undefined).map((work) => work.bookId),
        );
      }
      this.bookChanges.notify({ userId: user.id });

      this.logger.log(
        `[${event}] [end] userId=${user.id} collectionId=${collectionId} durationMs=${Date.now() - startedAt} workCount=${works.length} - add to next up completed`,
      );
      return this.buildState(collectionId);
    } catch (error) {
      this.logFailure(event, user.id, startedAt, error);
      throw error;
    }
  }

  async removeBooks(bookIds: number[], user: RequestUser): Promise<NextUpState> {
    const collectionId = await this.resolveCollectionId(user.id, false);
    if (collectionId === null) return this.buildState(null);

    const [entries, workKeys] = await Promise.all([this.repo.findEntries(collectionId), this.repo.findWorkKeys(bookIds)]);
    const works = new Set(bookIds.map((bookId) => workKeys.get(bookId) ?? `b${bookId}`));
    const removed = await this.repo.removeBooks(
      collectionId,
      entries.filter((entry) => works.has(entry.workKey)).map((entry) => entry.bookId),
    );
    if (removed > 0) this.bookChanges.notify({ userId: user.id });
    return this.buildState(collectionId);
  }

  /**
   * Orders the submitted books among themselves by handing them their own positions back in the new
   * order. Books left out keep their place, so a page that shows only part of the queue can reorder it.
   */
  async reorder(bookIds: number[], user: RequestUser): Promise<NextUpState> {
    if (new Set(bookIds).size !== bookIds.length) throw new BadRequestException('Duplicate book IDs are not allowed in reorder payload');
    const collectionId = await this.resolveCollectionId(user.id, false);
    if (collectionId === null) throw new BadRequestException('Next Up is empty');

    const positionByBook = new Map((await this.repo.findEntries(collectionId)).map((entry) => [entry.bookId, entry.position]));
    if (bookIds.some((bookId) => !positionByBook.has(bookId))) throw new BadRequestException('Every book must already be in Next Up');

    const positions = bookIds.map((bookId) => positionByBook.get(bookId)!).sort((a, b) => a - b);
    await this.repo.placeBooks(
      collectionId,
      bookIds.map((bookId, index) => ({ bookId, position: positions[index] })),
    );
    this.bookChanges.notify({ userId: user.id });
    return this.buildState(collectionId);
  }

  /** Books the user finished leave the queue, with every linked edition of them. Never throws. */
  async removeFinished(userId: number, bookIds: number[]): Promise<void> {
    if (bookIds.length === 0) return;
    const startedAt = Date.now();
    try {
      const removed = await this.repo.removeWorksForUser(userId, bookIds);
      if (removed > 0) {
        this.bookChanges.notify({ userId });
        this.logger.log(
          `[next_up.auto_remove] [end] userId=${userId} bookCount=${bookIds.length} durationMs=${Date.now() - startedAt} removedCount=${removed} - finished books left next up`,
        );
      }
    } catch (error) {
      this.logFailure('next_up.auto_remove', userId, startedAt, error);
    }
  }

  private logFailure(event: string, userId: number, startedAt: number, error: unknown): void {
    const errorClass = error instanceof Error ? error.name : 'Error';
    const errorMessage = sanitizeLogValue(error instanceof Error ? error.message : String(error));
    this.logger.warn(
      `[${event}] [fail] userId=${userId} durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="${errorMessage}" - next up update failed`,
    );
  }
}
