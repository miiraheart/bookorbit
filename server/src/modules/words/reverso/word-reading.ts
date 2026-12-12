import type { WordConjugation, WordTranslation, WordVerbForm } from '@bookorbit/types';

import { MAX_TRANSLATIONS, normalizeWord, type ParsedEntry, type ParsedTranslation } from './reverso.parse';

/** What Reverso's conjugator said about the written word, when the word is one of a verb's forms. */
export interface VerbMatch {
  table: WordConjugation;
  verbForms: WordVerbForm[];
}

export interface WordReading {
  lemma: string;
  pos: string | null;
  verbForms: WordVerbForm[];
  conjugation: WordConjugation | null;
  translations: WordTranslation[];
  /** The verb reading Reverso's conjugator also knows, when the word is read as a noun here. */
  alsoVerb: { infinitive: string; verbForms: WordVerbForm[] } | null;
}

const isVerbPos = (pos: string | null): boolean => !!pos && /^v/i.test(pos);
const isOtherPos = (pos: string | null): boolean => !!pos && !isVerbPos(pos);
/** English subject pronouns: a sentence translation that starts with one reads the word as a verb ("she walks"). */
const SUBJECTS = new Set(['i', 'you', 'he', 'she', 'it', 'we', 'they']);

function entriesOf(parsed: ParsedTranslation): ParsedEntry[] {
  return parsed.entries ?? [{ headword: '', isBaseForm: false, pos: parsed.pos, translations: parsed.translations }];
}

/** Reverso's own headword for the written form read as a noun, adjective or adverb (étoiles gives étoile). */
function otherBase(parsed: ParsedTranslation): ParsedEntry | null {
  return entriesOf(parsed).find((entry) => entry.isBaseForm && isOtherPos(entry.pos) && entry.headword) ?? null;
}

/** The block that holds the noun or adjective meanings: its base headword, or the written form itself (livre: book). */
function otherBlock(parsed: ParsedTranslation): ParsedEntry | null {
  const first = entriesOf(parsed)[0];
  return otherBase(parsed) ?? (first && isOtherPos(first.pos) ? first : null);
}

function verbBlocks(parsed: ParsedTranslation): ParsedEntry[] {
  return entriesOf(parsed).filter((entry) => entry.isBaseForm && isVerbPos(entry.pos));
}

/** Reverso answered for another string than the word asked (peut-être came back as "peut être"). */
export function sourceRewritten(parsed: ParsedTranslation, word: string): boolean {
  const headword = entriesOf(parsed)[0]?.headword;
  return !!headword && normalizeWord(headword) !== normalizeWord(word);
}

/** True when only the sentence can tell: the dictionary has a noun or adjective reading and the conjugator a verb form. */
export function needsSentence(parsed: ParsedTranslation, verb: VerbMatch | null, word = ''): boolean {
  return (!!verb && !!otherBlock(parsed)) || sourceRewritten(parsed, word);
}

/** A noun, adjective or adverb translation; participles (pp, prtp) belong to the verb. */
const isNounish = (pos: string | null): boolean => !!pos && /^(n|adj|adv)/i.test(pos) && !/p(p|rtp)/i.test(pos);

/**
 * The one-word English translations of blocks, e.g. door, gate for porte. `kind` keeps only the
 * translations Reverso tags that way: a noun block also lists verb meanings (aperçu: saw).
 */
function englishWords(entries: ParsedEntry[], kind: 'noun' | 'verb'): Set<string> {
  const keep = (pos: string | null) => (kind === 'noun' ? isNounish(pos) : !isNounish(pos));
  return new Set(
    entries.flatMap((entry) => entry.translations.filter((t) => keep(t.pos)).map((t) => t.text.toLowerCase())).filter((t) => /^[a-z]{3,}$/.test(t)),
  );
}

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
}

/** True when the English text uses one of these words, inflected or plural (doors, closes, delivered). */
function usesAny(text: string, words: Iterable<string>): boolean {
  const list = [...words];
  return tokens(text).some((token) => list.some((w) => token === w || [`${w}s`, `${w}es`, `${w}ed`, `${w}d`, `${w}ing`].includes(token)));
}

/**
 * Which reading Reverso's best translation of the sentence uses: "this book is fascinating" uses
 * the noun livre (book), "deliver the package" the verb livrer, "she walks quickly" starts with a
 * subject. Words both blocks share (walk, march) prove nothing. Null when it cannot tell.
 */
export function sentenceReading(parsed: ParsedTranslation, segment: ParsedTranslation | null): 'other' | 'verb' | null {
  const best = segment?.translations[0]?.text;
  const block = otherBlock(parsed);
  if (!best || !block) return null;
  const nounWords = englishWords([block], 'noun');
  const verbWords = englishWords(verbBlocks(parsed), 'verb');
  const onlyNoun = [...nounWords].filter((w) => !verbWords.has(w));
  const onlyVerb = [...verbWords].filter((w) => !nounWords.has(w));
  if (usesAny(best, onlyNoun)) return 'other';
  if (usesAny(best, onlyVerb)) return 'verb';
  if (SUBJECTS.has(tokens(best)[0] ?? '')) return 'verb';
  return null;
}

/**
 * Combines Reverso's dictionary reply, its conjugator and, when asked, its sentence translation
 * into one reading. Every value comes from Reverso; none is guessed.
 */
export function readWord(word: string, parsed: ParsedTranslation, verb: VerbMatch | null, segment: ParsedTranslation | null): WordReading {
  const entries = entriesOf(parsed);
  const block = otherBlock(parsed);
  const said = verb ? sentenceReading(parsed, segment) : null;
  const readAsVerb = !!verb && (said ? said === 'verb' : !isOtherPos(parsed.pos));
  const nounWords = block ? englishWords([block], 'noun') : new Set<string>();
  const written = entries[0]?.translations ?? [];

  if (verb && readAsVerb) {
    const fromWritten = written.filter((t) => !isNounish(t.pos) && !usesAny(t.text, nounWords));
    return {
      lemma: verb.table.infinitive,
      pos: 'v',
      verbForms: verb.verbForms,
      conjugation: verb.table,
      translations: [...verbBlocks(parsed).flatMap((e) => e.translations), ...fromWritten].slice(0, MAX_TRANSLATIONS),
      alsoVerb: null,
    };
  }

  const base = otherBase(parsed);
  const sentenceTranslations = sourceRewritten(parsed, word) ? (segment?.translations ?? []) : [];
  const fromWritten = verb && block ? written.filter((t) => isNounish(t.pos) || usesAny(t.text, nounWords)) : written;
  const others = entries.filter((entry, i) => i > 0 && !isVerbPos(entry.pos)).flatMap((e) => e.translations);
  return {
    lemma: base && normalizeWord(base.headword) !== normalizeWord(word) ? base.headword : word,
    pos: parsed.pos ?? base?.pos ?? null,
    verbForms: [],
    conjugation: null,
    translations: (sentenceTranslations.length ? sentenceTranslations : [...fromWritten, ...others]).slice(0, MAX_TRANSLATIONS),
    alsoVerb: verb ? { infinitive: verb.table.infinitive, verbForms: verb.verbForms } : null,
  };
}
