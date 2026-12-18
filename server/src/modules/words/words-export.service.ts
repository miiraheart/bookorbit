import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  ANKI_DECK_ID,
  ANKI_NOTE_CSS,
  ANKI_NOTE_FIELDS,
  ANKI_NOTE_TEMPLATE,
  ANKI_NOTE_TYPE_ID,
  ANKI_NOTE_TYPE_NAME,
  type AnkiNoteField,
  type Word,
  type WordConjugation,
  type WordExportScope,
} from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { writeApkg, type ApkgModel, type ApkgNote } from './anki-apkg';
import type { ParsedTranslation } from './reverso/reverso.parse';
import { WordsAudioService } from './words-audio.service';
import { WordsCacheRepository } from './words-cache.repository';
import { isPhrase, lookupKey, WordsLookupService } from './words-lookup.service';
import { WordsService } from './words.service';

const PAGE = 200;
/** Clips are cut for at most this many words per package, so a large deck still finishes. */
const MAX_AUDIO_PER_EXPORT = 300;

/** The note's identity in Anki: stable across exports, so a re-import updates instead of duplicating. */
export function ankiNoteId(wordId: number): string {
  return `bookorbit-word-${wordId}`;
}

export function audioFileName(wordId: number): string {
  return `bookorbit-word-${wordId}.mp3`;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

/** The sentence with the word met in it in bold. */
export function markedSentence(sentence: string, surface: string): string {
  const safe = escapeHtml(sentence);
  const word = escapeHtml(surface);
  const at = word ? safe.toLowerCase().indexOf(word.toLowerCase()) : -1;
  return at < 0 ? safe : `${safe.slice(0, at)}<b>${safe.slice(at, at + word.length)}</b>${safe.slice(at + word.length)}`;
}

/** Reverso marks examples with `<em>`; everything else is escaped. */
function exampleHtml(text: string): string {
  return escapeHtml(text).replace(/&lt;(\/?)em&gt;/g, '<$1em>');
}

export function noteFields(
  word: Word,
  extras: { examples: ParsedTranslation['examples']; conjugation: WordConjugation | null; audio: boolean },
): Record<AnkiNoteField, string> {
  const first = word.occurrences[0];
  const present = extras.conjugation?.tenses.find((t) => t.tense === 'Présent') ?? extras.conjugation?.tenses[0];
  return {
    BookOrbitId: ankiNoteId(word.id),
    Word: escapeHtml(first?.surface ?? word.lemma),
    Lemma: escapeHtml(word.lemma),
    Translation: escapeHtml(word.translations.join(', ')),
    POS: escapeHtml(word.pos ?? ''),
    Sentence: first ? markedSentence(first.sentence, first.surface) : '',
    SentenceEN: '',
    Examples: extras.examples
      .slice(0, 3)
      .map((e) => `${exampleHtml(e.source)}<br><i>${exampleHtml(e.target)}</i>`)
      .join('<br><br>'),
    Conjugation: present ? `${escapeHtml(present.tense)}: ${present.forms.map(escapeHtml).join(', ')}` : '',
    Definition: escapeHtml(word.definition ?? '').replace(/\n/g, '<br>'),
    Book: escapeHtml([first?.bookTitle, first?.chapterTitle].filter(Boolean).join(' · ')),
    Audio: extras.audio ? `[sound:${audioFileName(word.id)}]` : '',
  };
}

/** The "BookOrbit Word" note type, frozen: its fields and id never change, so imports keep updating the same notes. */
export const ANKI_MODEL: ApkgModel = {
  id: ANKI_NOTE_TYPE_ID,
  name: ANKI_NOTE_TYPE_NAME,
  fields: [...ANKI_NOTE_FIELDS],
  sortField: 'Lemma',
  css: ANKI_NOTE_CSS,
  templates: [{ name: ANKI_NOTE_TEMPLATE.name, questionFormat: ANKI_NOTE_TEMPLATE.front, answerFormat: ANKI_NOTE_TEMPLATE.back }],
};

export interface ExportScope {
  scope: WordExportScope;
  id?: number;
}

/** Every cell quoted; a cell that a spreadsheet would run as a formula is kept as text. */
export function csvCell(value: string | null | undefined): string {
  const text = (value ?? '').replace(/[\r\n]+/g, ' ').trimStart();
  const safe = /^[=+\-@\t]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

const CSV_HEADER = ['lemma', 'word', 'translations', 'status', 'pos', 'sentence', 'book', 'chapter', 'notes', 'definition', 'saved'];

function csvRow(word: Word): string {
  const first = word.occurrences[0];
  return [
    word.lemma,
    first?.surface ?? '',
    word.translations.join(', '),
    word.status,
    word.pos ?? '',
    first?.sentence ?? '',
    first?.bookTitle ?? '',
    first?.chapterTitle ?? '',
    word.notes ?? '',
    word.definition ?? '',
    word.createdAt.slice(0, 10),
  ]
    .map(csvCell)
    .join(',');
}

interface BuiltPackage {
  bytes: Buffer;
  notes: number;
  clips: number;
}

export type AnkiPackageSource = { ids: readonly number[] } | (ExportScope & { page: number });

/** A reader's words as a file, read a page at a time from her own list. */
@Injectable()
export class WordsExportService {
  private readonly logger = new Logger(WordsExportService.name);

  constructor(
    private readonly words: WordsService,
    private readonly cache: WordsCacheRepository,
    private readonly lookups: WordsLookupService,
    private readonly audio: WordsAudioService,
  ) {}

  /** Each word's note fields, from saved data and kept lookups read in batches: no new Reverso request. */
  private async notesFor(
    words: readonly Word[],
    withAudio: (word: Word) => Promise<boolean> | boolean,
  ): Promise<{ word: Word; fields: Record<AnkiNoteField, string> }[]> {
    const keys = words.map((word) => {
      const first = word.occurrences[0];
      return first
        ? {
            kind: isPhrase(first.surface) ? ('segment' as const) : ('translate' as const),
            key: lookupKey(first.surface, first.sentence || first.surface),
          }
        : null;
    });
    const [translations, segments, conjugations] = await Promise.all([
      this.cache.takeMany<ParsedTranslation>(
        'translate',
        keys.flatMap((k) => (k?.kind === 'translate' ? [k.key] : [])),
      ),
      this.cache.takeMany<ParsedTranslation>(
        'segment',
        keys.flatMap((k) => (k?.kind === 'segment' ? [k.key] : [])),
      ),
      this.lookups.cachedConjugations(words.map((word) => word.lemma)),
    ]);
    const out: { word: Word; fields: Record<AnkiNoteField, string> }[] = [];
    for (const [index, word] of words.entries()) {
      const key = keys[index];
      const lookup = key ? (key.kind === 'translate' ? translations : segments).get(key.key) : undefined;
      const audio = await withAudio(word);
      out.push({ word, fields: noteFields(word, { examples: lookup?.examples ?? [], conjugation: conjugations.get(word.lemma) ?? null, audio }) });
    }
    return out;
  }

  /** An Anki package of the words in scope, each note built from saved data and kept lookups: no new Reverso request. */
  async apkg(user: RequestUser, scope: ExportScope, deckName: string): Promise<Buffer> {
    const built = await this.logged(user, `scope=${scope.scope} id=${scope.id ?? 'none'}`, async () => {
      const words: Word[] = [];
      for await (const page of this.pages(user, scope)) words.push(...page);
      return this.packageOf(user, words, deckName);
    });
    return built.bytes;
  }

  /**
   * The package AnkiConnect imports on the reader's Mac: the same notes, guids and note type as the
   * download, so a collection fed from both never holds a word twice. A scope goes a page at a time,
   * which keeps each package and its clips bounded; `ids` names words just saved.
   */
  async ankiPackage(user: RequestUser, source: AnkiPackageSource, deckName: string): Promise<BuiltPackage & { nextPage: number | null }> {
    const label = 'ids' in source ? `ids=${source.ids.length}` : `scope=${source.scope} id=${source.id ?? 'none'} page=${source.page}`;
    return this.logged(user, label, async () => {
      if ('ids' in source) {
        const words: Word[] = [];
        for (const id of new Set(source.ids)) {
          const word = await this.words.get(user, id).catch((error: unknown) => {
            if (error instanceof NotFoundException) return null;
            throw error;
          });
          if (word) words.push(word);
        }
        if (words.length === 0) throw new NotFoundException('None of these words is yours to send');
        return { ...(await this.packageOf(user, words, deckName)), nextPage: null };
      }
      const { items, total } = await this.words.list(user, { ...this.scopeFilter(source), page: source.page, pageSize: PAGE });
      const nextPage = items.length === PAGE && source.page * PAGE < total ? source.page + 1 : null;
      return { ...(await this.packageOf(user, items, deckName)), nextPage };
    });
  }

  private async packageOf(user: RequestUser, words: readonly Word[], deckName: string): Promise<BuiltPackage> {
    const media: { name: string; bytes: Buffer }[] = [];
    const built = await this.notesFor(words, async (word) => {
      const first = word.occurrences[0];
      if (!first?.hasAudio || media.length >= MAX_AUDIO_PER_EXPORT) return false;
      const clip = await this.audio.occurrenceClip(user, first.id).catch(() => null);
      if (clip) media.push({ name: audioFileName(word.id), bytes: clip });
      return !!clip;
    });
    const notes: ApkgNote[] = built.map(({ word, fields }) => ({
      guid: ankiNoteId(word.id),
      fields: ANKI_NOTE_FIELDS.map((name) => fields[name]),
      tags: ['bookorbit', word.status],
    }));
    const bytes = await writeApkg({ deck: { id: ANKI_DECK_ID, name: deckName }, model: ANKI_MODEL, notes, media });
    return { bytes, notes: notes.length, clips: media.length };
  }

  private async logged<T extends BuiltPackage>(user: RequestUser, label: string, run: () => Promise<T>): Promise<T> {
    const startedAt = Date.now();
    this.logger.log(`[words.export] [start] userId=${user.id} ${label} format=apkg - export started`);
    try {
      const result = await run();
      this.logger.log(
        `[words.export] [end] userId=${user.id} ${label} format=apkg notes=${result.notes} clips=${result.clips} bytes=${result.bytes.length} durationMs=${Date.now() - startedAt} - words exported`,
      );
      return result;
    } catch (error) {
      this.logger.warn(
        `[words.export] [fail] userId=${user.id} ${label} format=apkg durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - export failed`,
      );
      throw error;
    }
  }

  /** One row per word with the first place it was met, readable by Excel (BOM, CRLF). */
  async csv(user: RequestUser, scope: ExportScope): Promise<string> {
    const startedAt = Date.now();
    this.logger.log(`[words.export] [start] userId=${user.id} scope=${scope.scope} id=${scope.id ?? 'none'} format=csv - export started`);
    const lines = [CSV_HEADER.join(',')];
    try {
      for await (const page of this.pages(user, scope)) for (const word of page) lines.push(csvRow(word));
    } catch (error) {
      this.logger.warn(
        `[words.export] [fail] userId=${user.id} scope=${scope.scope} format=csv durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - export failed`,
      );
      throw error;
    }
    this.logger.log(
      `[words.export] [end] userId=${user.id} scope=${scope.scope} format=csv words=${lines.length - 1} durationMs=${Date.now() - startedAt} - words exported`,
    );
    return `\ufeff${lines.join('\r\n')}\r\n`;
  }

  private scopeFilter(scope: ExportScope): { bookId?: number; sessionId?: number } {
    if (scope.scope !== 'all' && !scope.id) throw new NotFoundException('Choose a book or a lesson to export');
    return scope.scope === 'book' ? { bookId: scope.id } : scope.scope === 'session' ? { sessionId: scope.id } : {};
  }

  private async *pages(user: RequestUser, scope: ExportScope): AsyncGenerator<Word[]> {
    const filter = this.scopeFilter(scope);
    for (let page = 1; ; page++) {
      const { items, total } = await this.words.list(user, { ...filter, page, pageSize: PAGE });
      yield items;
      if (items.length < PAGE || page * PAGE >= total) return;
    }
  }
}
