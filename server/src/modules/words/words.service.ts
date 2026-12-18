import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  WORD_MAX_LENGTH,
  WORD_NOTE_MAX_LENGTH,
  WORD_OCCURRENCES_SHOWN,
  WORD_SENTENCE_MAX_LENGTH,
  WORD_SESSION_TITLE_MAX,
  WORD_TRANSLATIONS_MAX,
  type AnkiSyncedRequest,
  type SavedLemma,
  type SaveWordRequest,
  type UpdateWordRequest,
  type Word,
  type WordBook,
  type WordListQuery,
  type WordListResponse,
  type WordSession,
  type WordStatus,
} from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { WordOccurrenceRow, WordRow, WordSessionRow } from '../../db/schema';
import { AnnotationService } from '../annotation/annotation.service';
import { BookService } from '../book/book.service';
import { conjugatedForms, normalizeWord } from './reverso/reverso.parse';
import { WordsLookupService } from './words-lookup.service';
import { WordsRepository, type PlaceScope } from './words.repository';

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;

export function cleanTranslations(values: readonly unknown[] | undefined): string[] {
  const out: string[] = [];
  for (const value of values ?? []) {
    if (typeof value !== 'string') continue;
    const text = value.replace(/\s+/g, ' ').trim().slice(0, WORD_MAX_LENGTH);
    if (text && !out.some((existing) => existing.toLowerCase() === text.toLowerCase())) out.push(text);
  }
  return out.slice(0, WORD_TRANSLATIONS_MAX);
}

/** A place a word was met, with its book's title when the reader may still open that book. */
type OccurrenceView = WordOccurrenceRow & { bookTitle: string | null };

/** The first places of some words, and how many places each has in all. */
interface WordPlaces {
  occurrences: OccurrenceView[];
  counts: ReadonlyMap<number, number>;
}

function occurrenceDto(row: OccurrenceView) {
  return {
    id: row.id,
    wordId: row.wordId,
    bookId: row.bookId,
    bookTitle: row.bookTitle,
    bookFileId: row.bookFileId,
    surface: row.surface,
    sentence: row.sentence,
    cfi: row.cfi,
    chapterTitle: row.chapterTitle,
    sessionId: row.sessionId,
    annotationId: row.annotationId,
    hasAudio: !!row.fragment && row.bookFileId !== null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function wordDto(row: WordRow, places: WordPlaces): Word {
  return {
    id: row.id,
    language: 'fr',
    lemma: row.lemma,
    pos: row.pos,
    status: row.status as WordStatus,
    translations: row.translations,
    notes: row.notes,
    definition: row.definition,
    occurrences: places.occurrences.filter((o) => o.wordId === row.id).map(occurrenceDto),
    occurrenceCount: places.counts.get(row.id) ?? 0,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function sessionDto(row: Pick<WordSessionRow, 'id' | 'title' | 'startedAt' | 'endedAt'>, wordCount = 0): WordSession {
  return { id: row.id, title: row.title, startedAt: row.startedAt.toISOString(), endedAt: row.endedAt?.toISOString() ?? null, wordCount };
}

@Injectable()
export class WordsService {
  private readonly logger = new Logger(WordsService.name);

  constructor(
    private readonly repo: WordsRepository,
    private readonly books: BookService,
    private readonly annotations: AnnotationService,
    private readonly lookup: WordsLookupService,
  ) {}

  async list(user: RequestUser, query: WordListQuery): Promise<WordListResponse> {
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(query.pageSize ?? DEFAULT_PAGE_SIZE)));
    if (query.bookId !== undefined) await this.books.verifyBookAccess(query.bookId, user);
    const { rows, total } = await this.repo.list(user.id, query, page, pageSize);
    const scope: PlaceScope | undefined =
      query.bookId !== undefined ? { bookId: query.bookId } : query.sessionId !== undefined ? { sessionId: query.sessionId } : undefined;
    const occurrences = await this.occurrencesOf(
      user,
      rows.map((r) => r.id),
      scope,
    );
    return { items: rows.map((row) => wordDto(row, occurrences)), total, page, pageSize };
  }

  async get(user: RequestUser, id: number): Promise<Word> {
    const row = await this.repo.findById(user.id, id);
    if (!row) throw new NotFoundException(`Word ${id} not found`);
    return wordDto(row, await this.occurrencesOf(user, [id]));
  }

  /** The books the reader saved words in; a book she may no longer open keeps its count but not its title. */
  async savedBooks(user: RequestUser): Promise<WordBook[]> {
    const rows = await this.repo.bookCounts(user.id);
    const titles =
      rows.length > 0
        ? await this.books.visibleBookTitles(
            rows.map((row) => row.bookId),
            user,
          )
        : new Map<number, string | null>();
    // A book she may no longer open cannot be listed by: its words stay in All.
    return rows
      .filter((row) => titles.has(row.bookId))
      .map((row) => ({ bookId: row.bookId, title: titles.get(row.bookId) ?? null, wordCount: row.wordCount }));
  }

  /** Records what the reader's Anki received for one of her words; another reader's word reads as missing. */
  async markAnkiSynced(user: RequestUser, request: AnkiSyncedRequest): Promise<void> {
    const word = await this.repo.findById(user.id, request.wordId);
    if (!word) throw new NotFoundException(`Word ${request.wordId} not found`);
    await this.repo.recordAnkiSync(user.id, request.wordId, request.noteId, request.hash);
  }

  /** One lesson for its sheet, however old; another reader's reads as missing. */
  async session(user: RequestUser, id: number): Promise<WordSession> {
    const row = await this.repo.findSession(user.id, id);
    if (!row) throw new NotFoundException(`Lesson ${id} not found`);
    return sessionDto(row, await this.repo.sessionWordCount(user.id, id));
  }

  private async occurrencesOf(user: RequestUser, wordIds: number[], scope?: PlaceScope): Promise<WordPlaces> {
    const [rows, counts] = await Promise.all([
      this.repo.occurrencesOf(user.id, wordIds, WORD_OCCURRENCES_SHOWN, scope),
      this.repo.occurrenceCounts(user.id, wordIds),
    ]);
    const titles =
      rows.length > 0 ? await this.books.visibleBookTitles([...new Set(rows.map((row) => row.bookId))], user) : new Map<number, string | null>();
    return { occurrences: rows.map((row) => ({ ...row, bookTitle: titles.get(row.bookId) ?? null })), counts };
  }

  /** Saves a word met in a book: the word once per lemma, plus this occurrence, in the open lesson if any. */
  async save(user: RequestUser, request: SaveWordRequest): Promise<Word> {
    const startedAt = Date.now();
    const lemma = normalizeWord(request.lemma).slice(0, WORD_MAX_LENGTH);
    const surface = request.surface.replace(/\s+/g, ' ').trim().slice(0, WORD_MAX_LENGTH);
    const sentence = request.sentence.replace(/\s+/g, ' ').trim().slice(0, WORD_SENTENCE_MAX_LENGTH);
    if (!lemma || !surface) throw new BadRequestException('A word and its lemma are needed');
    await this.books.verifyBookAccess(request.bookId, user);
    if (request.bookFileId != null) {
      const file = await this.books.verifyFileAccess(request.bookFileId, user);
      if (file.bookId !== request.bookId) throw new BadRequestException('The file does not belong to this book');
    }
    if (request.annotationId != null && !(await this.annotations.ownsHighlight(request.bookId, request.annotationId, user))) {
      throw new NotFoundException(`Highlight ${request.annotationId} not found in this book`);
    }

    const { word, session } = await this.repo.savingFor(user.id, async (repo) => {
      const existing = await repo.findByLemma(user.id, 'fr', lemma);
      const offered = cleanTranslations(request.translations);
      const word = existing
        ? ((await repo.updateWord(user.id, existing.id, {
            translations: cleanTranslations([...existing.translations, ...offered]),
            ...(request.definition && !existing.definition && { definition: request.definition.slice(0, WORD_NOTE_MAX_LENGTH) }),
          })) ?? existing)
        : await repo.insertWord({
            userId: user.id,
            language: 'fr',
            lemma,
            pos: request.pos?.slice(0, 32) ?? null,
            translations: offered,
            definition: request.definition?.slice(0, WORD_NOTE_MAX_LENGTH) ?? null,
          });

      const session = await repo.activeSession(user.id);
      await repo.insertOccurrence({
        wordId: word.id,
        userId: user.id,
        bookId: request.bookId,
        bookFileId: request.bookFileId ?? null,
        surface,
        sentence,
        cfi: request.cfi ?? null,
        chapterTitle: request.chapterTitle?.slice(0, 500) ?? null,
        fragment: request.fragment?.slice(0, 1000) ?? null,
        sessionId: session?.id ?? null,
        annotationId: request.annotationId ?? null,
      });
      return { word, session };
    });
    await this.lookup.keepLookup(surface, sentence).catch(() => undefined);
    this.logger.log(
      `[words.save] [end] userId=${user.id} wordId=${word.id} bookId=${request.bookId} session=${session?.id ?? 'none'} durationMs=${Date.now() - startedAt} - word saved`,
    );
    return this.get(user, word.id);
  }

  async update(user: RequestUser, id: number, request: UpdateWordRequest): Promise<Word> {
    const row = await this.repo.updateWord(user.id, id, {
      ...(request.status !== undefined && { status: request.status }),
      ...(request.translations !== undefined && { translations: cleanTranslations(request.translations) }),
      ...(request.notes !== undefined && { notes: request.notes?.slice(0, WORD_NOTE_MAX_LENGTH) || null }),
      ...(request.definition !== undefined && { definition: request.definition?.slice(0, WORD_NOTE_MAX_LENGTH) || null }),
    });
    if (!row) throw new NotFoundException(`Word ${id} not found`);
    return this.get(user, id);
  }

  async remove(user: RequestUser, id: number): Promise<void> {
    const highlights = await this.repo.deleteWord(user.id, id);
    if (highlights === null) throw new NotFoundException(`Word ${id} not found`);
    await this.removeUnusedHighlights(user, highlights);
  }

  async removeOccurrence(user: RequestUser, id: number): Promise<void> {
    const row = await this.repo.deleteOccurrence(user.id, id);
    if (!row) throw new NotFoundException(`Occurrence ${id} not found`);
    if (row.annotationId !== null) await this.removeUnusedHighlights(user, [{ bookId: row.bookId, annotationId: row.annotationId }]);
  }

  /** A highlight goes with the last saved word that marks it, never while another still does. */
  private async removeUnusedHighlights(user: RequestUser, highlights: { bookId: number; annotationId: number }[]): Promise<void> {
    if (highlights.length === 0) return;
    const inUse = await this.repo.highlightsInUse(
      user.id,
      highlights.map(({ annotationId }) => annotationId),
    );
    for (const { bookId, annotationId } of highlights) if (!inUse.has(annotationId)) await this.removeHighlight(user, bookId, annotationId);
  }

  /** Saved lemmas with every written form Reverso's conjugator gave for them, so the reader can underline them. */
  async savedLemmas(user: RequestUser, bookId?: number): Promise<SavedLemma[]> {
    if (bookId !== undefined) await this.books.verifyBookAccess(bookId, user);
    const rows = await this.repo.savedLemmas(user.id);
    const tables = await this.lookup.cachedConjugations(rows.map((row) => row.lemma));
    const out: SavedLemma[] = [];
    for (const { lemma, status, surfaces } of rows) {
      const table = tables.get(lemma);
      const forms = [...(table ? conjugatedForms(table) : []), lemma, ...surfaces].map(normalizeWord);
      out.push({ lemma, status: status as WordStatus, forms: [...new Set(forms)] });
    }
    return out;
  }

  async sessions(user: RequestUser): Promise<WordSession[]> {
    const rows = await this.repo.sessions(user.id);
    return rows.map((row) => sessionDto(row, row.wordCount));
  }

  async activeSession(user: RequestUser): Promise<WordSession | null> {
    const row = await this.repo.activeSession(user.id);
    return row ? sessionDto(row) : null;
  }

  async startSession(user: RequestUser, title?: string): Promise<WordSession> {
    const name = title?.trim().slice(0, WORD_SESSION_TITLE_MAX) || `Lesson ${new Date().toISOString().slice(0, 10)}`;
    return sessionDto(await this.repo.startSession(user.id, name));
  }

  async updateSession(user: RequestUser, id: number, patch: { title?: string; end?: boolean }): Promise<WordSession> {
    const title = patch.title?.trim().slice(0, WORD_SESSION_TITLE_MAX);
    if (patch.title !== undefined && !title) throw new BadRequestException('A lesson needs a title');
    if (title === undefined && !patch.end) throw new BadRequestException('Nothing to change on the lesson');
    const row = await this.repo.updateSession(user.id, id, { title, end: patch.end });
    if (!row) throw new NotFoundException(`Lesson ${id} not found`);
    return sessionDto(row);
  }

  private async removeHighlight(user: RequestUser, bookId: number, annotationId: number): Promise<void> {
    const startedAt = Date.now();
    try {
      await this.annotations.deleteAnnotation(bookId, annotationId, user);
    } catch (error) {
      if (error instanceof NotFoundException) return;
      const err = error instanceof Error ? error : new Error(String(error));
      this.logger.warn(
        `[words.highlight] [fail] userId=${user.id} bookId=${bookId} annotationId=${annotationId} durationMs=${Date.now() - startedAt} errorClass=${err.name} error="${sanitizeLogValue(err.message)}" - could not remove a word highlight`,
      );
    }
  }
}
