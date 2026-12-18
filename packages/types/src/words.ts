/** Saved vocabulary from the reader: words, where they were met, lesson sessions and Anki sync. */

export const WORD_STATUSES = ["new", "learning", "known"] as const;
export type WordStatus = (typeof WORD_STATUSES)[number];

export const WORD_LANGUAGES = ["fr"] as const;
export type WordLanguage = (typeof WORD_LANGUAGES)[number];

/** Reverso directions offered: French words into English, and French examples beside them. */
export const WORD_DIRECTIONS = ["fr-en"] as const;
export type WordDirection = (typeof WORD_DIRECTIONS)[number];

export const WORD_MAX_LENGTH = 120;
export const WORD_SENTENCE_MAX_LENGTH = 1200;
export const WORD_NOTE_MAX_LENGTH = 4000;
export const WORD_TRANSLATIONS_MAX = 8;
export const WORD_SESSION_TITLE_MAX = 120;

/** The highlight a saved word gets in the book: an ordinary purple highlight, so devices show it as one. */
export const WORD_HIGHLIGHT_COLOR = "#C084FC";
export const WORD_HIGHLIGHT_STYLE = "highlight";

export interface WordTranslation {
  text: string;
  /** How often Reverso saw it; used to rank, shown as a bar. */
  count: number;
  pos: string | null;
}

export interface WordExample {
  /** French sentence with the word wrapped in `<em>`, as Reverso marks it. */
  source: string;
  target: string;
}

export type WordProviderState = "ok" | "unavailable";

export interface WordLookupRequest {
  word: string;
  sentence: string;
  /** Character index of the word in the sentence. */
  wordPos: number;
  /** The reader pressed "Try again now": ask Reverso even while it rests after a failure. */
  retryNow?: boolean;
}

/** Where a verb form sits in Reverso's conjugation table, e.g. Indicatif, Imparfait, il/elle. */
export interface WordVerbForm {
  mood: string;
  tense: string;
  person: string | null;
}

export interface WordConjugationTense {
  mood: string;
  tense: string;
  forms: string[];
}

export interface WordConjugation {
  infinitive: string;
  tenses: WordConjugationTense[];
}

/** Everything here comes from Reverso; nothing is guessed from another source. */
export interface WordLookupResult {
  word: string;
  /** The infinitive Reverso's conjugator gives for a verb form, else the word as written. */
  lemma: string;
  /** Part of speech as Reverso's dictionary gives it (n, v, adj...), or "v" when only its conjugator knows the form. */
  pos: string | null;
  /** Where the word sits in the conjugation table, when it is a verb form. */
  verbForms: WordVerbForm[];
  translations: WordTranslation[];
  examples: WordExample[];
  /** True when the selection had several words and Reverso translated it as a phrase. */
  phrase: boolean;
  /** Reverso's conjugation table, when the word is read as a verb form. */
  conjugation: WordConjugation | null;
  /** A verb reading Reverso's conjugator also knows when the word is read as a noun here (étoiles: tu étoiles, from étoiler). */
  alsoVerb: { infinitive: string; verbForms: WordVerbForm[] } | null;
  provider: WordProviderStatus;
  cached: boolean;
}

export interface WordProviderStatus {
  state: WordProviderState;
  /** ISO time Reverso is tried again, when it failed or blocked. */
  retryAt: string | null;
}

/** The Words module's daily upkeep: a Reverso check, and clearing lookups nobody used for a while. */
export const WORDS_UPKEEP_TASKS = ["reverso-check", "cache-sweep"] as const;
export type WordsUpkeepTask = (typeof WORDS_UPKEEP_TASKS)[number];
/** Each task runs once a day, or when a person retries a failed run from the Jobs page. */
export const WORDS_UPKEEP_TRIGGERS = ["schedule", "retry"] as const;
export type WordsUpkeepTrigger = (typeof WORDS_UPKEEP_TRIGGERS)[number];
export type WordsUpkeepStatus = "running" | "completed" | "failed";
/** Why a run failed: Reverso did not answer, answered without a translation for a known word, the run stopped (server restart or a lost end), or anything else. */
export const WORDS_UPKEEP_ERROR_CODES = ["unavailable", "no-translation", "interrupted", "error"] as const;
export type WordsUpkeepErrorCode = (typeof WORDS_UPKEEP_ERROR_CODES)[number];

export interface WordsInfo extends WordAppInfo {
  provider: WordProviderStatus;
}

export const WORD_AI_KINDS = ["define", "explain"] as const;
export type WordAiKind = (typeof WORD_AI_KINDS)[number];

export interface WordAiRequest {
  kind: WordAiKind;
  word: string;
  lemma: string;
  sentence: string;
}

export interface WordAiAnswer {
  kind: WordAiKind;
  text: string;
  cached: boolean;
}

export interface WordAppInfo {
  /** Define in French and Explain in this sentence are offered (an admin enabled the AI feature). */
  aiEnabled: boolean;
}

export interface WordOccurrence {
  id: number;
  wordId: number;
  bookId: number;
  bookTitle: string | null;
  bookFileId: number | null;
  surface: string;
  sentence: string;
  cfi: string | null;
  chapterTitle: string | null;
  sessionId: number | null;
  annotationId: number | null;
  /** The book has narration for this sentence, so a clip can be played and exported. */
  hasAudio: boolean;
  createdAt: string;
}

export interface Word {
  id: number;
  language: WordLanguage;
  lemma: string;
  pos: string | null;
  status: WordStatus;
  translations: string[];
  notes: string | null;
  definition: string | null;
  /** The first places the word was met, oldest first, at most `WORD_OCCURRENCES_SHOWN`; `occurrenceCount` says how many there are. */
  occurrences: WordOccurrence[];
  occurrenceCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SaveWordRequest {
  lemma: string;
  pos?: string | null;
  translations: string[];
  surface: string;
  sentence: string;
  bookId: number;
  bookFileId?: number | null;
  cfi?: string | null;
  chapterTitle?: string | null;
  /** Media-overlay text fragment of the sentence, for the audio clip. */
  fragment?: string | null;
  annotationId?: number | null;
  definition?: string | null;
}

export interface UpdateWordRequest {
  status?: WordStatus;
  translations?: string[];
  notes?: string | null;
  definition?: string | null;
}

export interface WordListQuery {
  bookId?: number;
  sessionId?: number;
  status?: WordStatus;
  q?: string;
  page?: number;
  pageSize?: number;
}

export interface WordListResponse {
  items: Word[];
  total: number;
  page: number;
  pageSize: number;
}

/** A saved lemma and its status, for underlining later occurrences in a book. */
export interface SavedLemma {
  lemma: string;
  status: WordStatus;
  forms: string[];
}

export interface WordSession {
  id: number;
  title: string;
  startedAt: string;
  endedAt: string | null;
  wordCount: number;
}

export interface StartWordSessionRequest {
  title?: string;
}

/** Places of a word shown with it: a word met a hundred times still loads as a short row. */
export const WORD_OCCURRENCES_SHOWN = 5;
/** The books with the most saved words listed for the by-book view. */
export const WORD_BOOKS_LISTED = 500;
/** The newest lessons listed for the lesson view. */
export const WORD_SESSIONS_LISTED = 200;

/** A book the reader saved words in, for the by-book view. */
export interface WordBook {
  bookId: number;
  /** Null when the reader may no longer open the book. */
  title: string | null;
  wordCount: number;
}

export type WordExportScope = "all" | "book" | "session";

/** The frozen field list of the "BookOrbit Word" note type. Never reorder or rename. */
export const ANKI_NOTE_FIELDS = [
  "BookOrbitId",
  "Word",
  "Lemma",
  "Translation",
  "POS",
  "Sentence",
  "SentenceEN",
  "Examples",
  "Conjugation",
  "Definition",
  "Book",
  "Audio",
] as const;
export type AnkiNoteField = (typeof ANKI_NOTE_FIELDS)[number];
export const ANKI_NOTE_TYPE_NAME = "BookOrbit Word";
export const ANKI_NOTE_TYPE_ID = 1797011000001;
/** Fixed so note GUIDs stay the same whatever the deck is called. */
export const ANKI_DECK_ID = 1797011000002;
/** The deck a package names when the reader gives none. */
export const ANKI_DEFAULT_DECK_NAME = "BookOrbit Words";

/** A word's note for AnkiConnect on the reader's Mac. */
export interface AnkiNotePayload {
  wordId: number;
  fields: Record<AnkiNoteField, string>;
  /** Content hash of the fields and audio, so an unchanged note is not sent again. */
  hash: string;
  audio: { filename: string; url: string } | null;
  /** Anki already has this note as it is now: sending it again changes nothing. */
  unchanged: boolean;
}

/** A step of a send to Anki: its notes, and the page to ask for next, if any. */
export interface AnkiNotesPage {
  notes: AnkiNotePayload[];
  nextPage: number | null;
}

export interface AnkiSyncedRequest {
  wordId: number;
  noteId: number;
  hash: string;
}

/** Notes asked for at once by AnkiConnect sends. */
export const ANKI_NOTES_PER_REQUEST = 200;

/** The card of the "BookOrbit Word" note type, the same in a package and through AnkiConnect. */
export const ANKI_NOTE_CSS =
  ".card{font-family:system-ui,sans-serif;font-size:20px;text-align:center}.sentence{font-size:22px;line-height:1.5}.muted{opacity:.7;font-size:16px}";
export const ANKI_NOTE_TEMPLATE = {
  name: "Meaning",
  front: '<div class="sentence">{{Sentence}}</div>{{Audio}}<div class="muted">{{Word}}</div>',
  back: '{{FrontSide}}<hr id="answer"><div><b>{{Lemma}}</b> <span class="muted">{{POS}}</span></div><div>{{Translation}}</div><div class="muted">{{Definition}}</div><div class="muted">{{Examples}}</div><div class="muted">{{Conjugation}}</div><div class="muted">{{Book}}</div>',
} as const;
