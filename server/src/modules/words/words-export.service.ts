import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AnkiExport } from 'anki-apkg-export';
import { createHash } from 'node:crypto';
import {
  ANKI_DECK_ID,
  ANKI_NOTE_FIELDS,
  ANKI_NOTE_TYPE_ID,
  ANKI_NOTE_TYPE_NAME,
  type AnkiNoteField,
  type AnkiNotePayload,
  type Word,
  type WordConjugation,
  type WordExportScope,
} from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import type { ParsedTranslation } from './reverso/reverso.parse';
import { Lemmatizer } from './lexique/lemmatizer';
import { WordsAudioService } from './words-audio.service';
import { WordsCacheRepository } from './words-cache.repository';
import { isPhrase, lookupKey } from './words-lookup.service';
import { WordsService } from './words.service';

const PAGE = 200;
const MAX_EXPORT_WORDS = 5_000;
/** Clips are cut for at most this many words per export, so a large deck still finishes. */
const MAX_AUDIO_PER_EXPORT = 300;

export interface ExportScope {
  scope: WordExportScope;
  id?: number;
}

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

export function fieldsHash(fields: Record<AnkiNoteField, string>): string {
  return createHash('sha256')
    .update(JSON.stringify(ANKI_NOTE_FIELDS.map((f) => fields[f])))
    .digest('hex');
}

const CARD_CSS =
  '.card{font-family:system-ui,sans-serif;font-size:20px;text-align:center;color:#222;background:#fff}.sentence{font-size:22px;line-height:1.5}.muted{color:#777;font-size:16px}';

export const ANKI_MODEL = {
  id: ANKI_NOTE_TYPE_ID,
  name: ANKI_NOTE_TYPE_NAME,
  fields: [...ANKI_NOTE_FIELDS],
  sortField: 'Lemma',
  css: CARD_CSS,
  templates: [
    {
      name: 'Meaning',
      questionFormat: '<div class="sentence">{{Sentence}}</div>{{Audio}}<div class="muted">{{Word}}</div>',
      answerFormat:
        '{{FrontSide}}<hr id="answer"><div><b>{{Lemma}}</b> <span class="muted">{{POS}}</span></div><div>{{Translation}}</div><div class="muted">{{Definition}}</div><div class="muted">{{Examples}}</div><div class="muted">{{Conjugation}}</div><div class="muted">{{Book}}</div>',
      requiredFields: ['Word'],
    },
  ],
};

/** Every cell quoted; a cell that a spreadsheet would run as a formula is kept as text. */
export function csvCell(value: string | null | undefined): string {
  const text = (value ?? '').replace(/\r?\n/g, ' ');
  const safe = /^[=+\-@\t]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

@Injectable()
export class WordsExportService {
  private readonly logger = new Logger(WordsExportService.name);

  constructor(
    private readonly words: WordsService,
    private readonly cache: WordsCacheRepository,
    private readonly lemmatizer: Lemmatizer,
    private readonly audio: WordsAudioService,
  ) {}

  async collect(user: RequestUser, scope: ExportScope): Promise<Word[]> {
    const filter = scope.scope === 'book' ? { bookId: scope.id } : scope.scope === 'session' ? { sessionId: scope.id } : {};
    if (scope.scope !== 'all' && !scope.id) throw new NotFoundException('Choose a book or a lesson to export');
    const out: Word[] = [];
    for (let page = 1; out.length < MAX_EXPORT_WORDS; page++) {
      const { items, total } = await this.words.list(user, { ...filter, page, pageSize: PAGE });
      out.push(...items);
      if (items.length < PAGE || out.length >= total) break;
    }
    return out.slice(0, MAX_EXPORT_WORDS);
  }

  /** What a note holds for each word, from saved data and the lookups kept for it: no new Reverso request. */
  async notes(
    user: RequestUser,
    words: Word[],
    withAudio: boolean,
  ): Promise<{ word: Word; fields: Record<AnkiNoteField, string>; audio: Buffer | null }[]> {
    const out: { word: Word; fields: Record<AnkiNoteField, string>; audio: Buffer | null }[] = [];
    let clips = 0;
    for (const word of words) {
      const first = word.occurrences[0];
      const lookup = first
        ? await this.cache.take<ParsedTranslation>(
            isPhrase(first.surface) ? 'segment' : 'translate',
            lookupKey(first.surface, first.sentence || first.surface),
          )
        : null;
      const infinitive = this.lemmatizer.infinitive(this.lemmatizer.lemmas(word.lemma));
      const conjugation = infinitive
        ? await this.cache.take<WordConjugation>('conjugation', createHash('sha256').update(infinitive).digest('hex'))
        : null;
      const withClip = first?.hasAudio && withAudio && clips < MAX_AUDIO_PER_EXPORT ? first : null;
      const audio = withClip ? await this.audio.occurrenceClip(user, withClip.id).catch(() => null) : null;
      if (audio) clips++;
      out.push({ word, fields: noteFields(word, { examples: lookup?.examples ?? [], conjugation, audio: !!audio }), audio });
    }
    return out;
  }

  async ankiPayloads(user: RequestUser, ids: number[]): Promise<AnkiNotePayload[]> {
    const words = await Promise.all(ids.slice(0, PAGE).map((id) => this.words.get(user, id)));
    const notes = await this.notes(user, words, false);
    return notes.map(({ word, fields }) => {
      const first = word.occurrences[0];
      const audio = first?.hasAudio ? { filename: audioFileName(word.id), url: `/api/v1/words/occurrences/${first.id}/audio` } : null;
      const withAudio = { ...fields, Audio: audio ? `[sound:${audio.filename}]` : '' };
      return { wordId: word.id, fields: withAudio, hash: fieldsHash(withAudio), audio };
    });
  }

  async apkg(user: RequestUser, scope: ExportScope, deckName: string): Promise<Buffer> {
    const startedAt = Date.now();
    const notes = await this.notes(user, await this.collect(user, scope), true);
    const deck = await AnkiExport.create(deckName, { deckId: ANKI_DECK_ID, model: ANKI_MODEL });
    try {
      for (const { word, fields, audio } of notes) {
        if (audio) deck.addMedia(audioFileName(word.id), audio);
        deck.addNote(fields, { noteId: ankiNoteId(word.id), tags: ['bookorbit', word.status] });
      }
      const bytes = Buffer.from(await deck.save());
      this.logger.log(
        `[words.export] [end] userId=${user.id} scope=${scope.scope} notes=${notes.length} bytes=${bytes.length} durationMs=${Date.now() - startedAt} - deck built`,
      );
      return bytes;
    } finally {
      deck.close();
    }
  }

  async csv(user: RequestUser, scope: ExportScope): Promise<string> {
    const header = ['lemma', 'word', 'translations', 'status', 'pos', 'sentence', 'book', 'chapter', 'notes', 'definition', 'saved'];
    const lines = (await this.collect(user, scope)).map((word) => {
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
    });
    return `\ufeff${[header.join(','), ...lines].join('\r\n')}\r\n`;
  }
}
