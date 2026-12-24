import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { isAudioFormat, Permission, READER_OPENABLE_FORMATS, type ReadingPositionHalf } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { backMoveTolerance, progressStampsOf, progressWriterKey } from '../../common/utils/progress-guard.utils';
import { AudiobookEbookProgressSyncService, type ChosenPlaces } from './audiobook-ebook-progress-sync.service';
import { BookRepository, type BookPositionTx, type StoredPositionStamps } from './book.repository';
import { BookService } from './book.service';

export interface ChosenPosition {
  /** Null for a session without a file: the book's file of the same format stands in. */
  bookFileId: number | null;
  format: string | null;
  percentage: number;
}

export type PositionSource = 'audio' | number;

export interface PlacedPosition {
  fileId: number;
  format: string;
  percentage: number;
  places: ChosenPlaces;
  moved: ReadingPositionHalf[];
}

export function holdsChosenPosition(format: string | null | undefined): boolean {
  const name = format?.toLowerCase();
  return !!name && (isAudioFormat(name) || READER_OPENABLE_FORMATS.has(name));
}

/**
 * Sets a book to a position its reader picked, on every half at once. Unlike a save from a reader,
 * it is never judged against what is stored: the choice is the newest word on where the book is.
 */
@Injectable()
export class ChosenPositionService {
  constructor(
    private readonly bookRepo: BookRepository,
    private readonly bookService: BookService,
    private readonly progressSync: AudiobookEbookProgressSyncService,
  ) {}

  /** Reads the book's files, so it runs before any transaction is opened. */
  async place(bookId: number, position: ChosenPosition, user: RequestUser): Promise<PlacedPosition> {
    const file = await this.fileOf(bookId, position);
    const places = file
      ? await this.progressSync.placeChosenPosition({ userId: user.id, bookId, bookFileId: file.id, percentage: position.percentage })
      : null;
    if (!file || !places) throw new UnprocessableEntityException('This book has no file that can open at that position');
    return { fileId: file.id, format: file.format, percentage: position.percentage, places, moved: this.halvesOf(places) };
  }

  /** Whether the book is still where this position left it, on the half the position was made on. */
  async isCurrent(bookId: number, position: ChosenPosition, user: RequestUser): Promise<boolean> {
    const file = await this.fileOf(bookId, position);
    if (!file) return false;
    if (isAudioFormat(file.format)) {
      const audio = await this.bookRepo.findAudioProgress(user.id, bookId);
      return this.isNear(audio?.percentage, position.percentage);
    }
    const text = await this.bookRepo.findProgress(user.id, file.id);
    return this.isNear(text?.percentage, position.percentage) || this.isNear(text?.narrationPercentage, position.percentage);
  }

  async save(
    bookId: number,
    placed: PlacedPosition,
    user: RequestUser,
    within?: { tx: BookPositionTx; expected: StoredPositionStamps },
  ): Promise<void> {
    await this.bookRepo.saveChosenPosition(
      {
        userId: user.id,
        bookId,
        texts: placed.places.texts,
        audio: placed.places.audio,
        chosenAt: new Date(),
        writtenBy: progressWriterKey(user),
        expected: within?.expected,
      },
      within?.tx,
    );
  }

  /** What an ordinary save tells the rest of the app, once the position is stored. */
  async announce(bookId: number, placed: PlacedPosition, user: RequestUser): Promise<void> {
    if (user.isSuperuser || user.permissions.includes(Permission.KoboSync)) {
      for (const text of placed.places.texts) {
        await this.bookService.syncKoboReadingStateForExternalProgress(user.id, text.fileId, text.percentage);
      }
    }
    const libraryId = await this.bookRepo.findLibraryIdByBookId(bookId);
    if (libraryId !== null) await this.bookService.autoUpdateReadStatusForProgress(user.id, { bookId, libraryId }, placed.percentage);
  }

  /** What a position was made on: the audio, or one text file. Null when no file here opens at it. */
  async sourceOf(bookId: number, position: ChosenPosition): Promise<PositionSource | null> {
    const file = await this.fileOf(bookId, position);
    if (!file) return null;
    return isAudioFormat(file.format) ? 'audio' : file.id;
  }

  /** Whether saving this placement moves the audio, or that text file. */
  moves(placed: PlacedPosition, source: PositionSource): boolean {
    return source === 'audio' ? placed.places.audio !== null : placed.places.texts.some((text) => text.fileId === source);
  }

  /** Whether a move of the text or of the audio carries the other along for this reader. */
  async movesTogether(bookId: number, user: RequestUser): Promise<boolean> {
    return (await this.bookRepo.findReadAloudSyncMode(user.id, bookId)) !== 'disabled';
  }

  async storedStamps(bookId: number, user: RequestUser): Promise<StoredPositionStamps> {
    const files = (await this.bookRepo.findAudioEbookProgressSyncFiles(bookId))?.files ?? [];
    const [audio, ...rows] = await Promise.all([
      this.bookRepo.findAudioProgress(user.id, bookId),
      ...files.map((file) => this.bookRepo.findProgress(user.id, file.id)),
    ]);
    return {
      texts: new Map(files.map((file, index) => [file.id, rows[index] ? progressStampsOf(rows[index]) : null])),
      audioRevision: audio?.revision ?? null,
    };
  }

  private isNear(stored: number | null | undefined, percentage: number): boolean {
    return stored != null && Math.abs(stored - percentage) <= backMoveTolerance(null);
  }

  private async fileOf(bookId: number, position: ChosenPosition): Promise<{ id: number; format: string } | null> {
    const files = (await this.bookRepo.findAudioEbookProgressSyncFiles(bookId))?.files ?? [];
    const format = position.format?.toLowerCase();
    const file =
      position.bookFileId !== null
        ? files.find((candidate) => candidate.id === position.bookFileId)
        : files.find((candidate) => !!format && candidate.format?.toLowerCase() === format);
    return file?.format && holdsChosenPosition(file.format) ? { id: file.id, format: file.format.toLowerCase() } : null;
  }

  private halvesOf(places: ChosenPlaces): ReadingPositionHalf[] {
    const moved: ReadingPositionHalf[] = [];
    if (places.texts.length > 0) moved.push('text');
    if (places.texts.some((text) => text.narration)) moved.push('narration');
    if (places.audio) moved.push('audio');
    return moved;
  }
}
