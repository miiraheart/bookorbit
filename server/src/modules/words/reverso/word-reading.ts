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

function entriesOf(parsed: ParsedTranslation): ParsedEntry[] {
  return parsed.entries ?? [{ headword: '', isBaseForm: false, pos: parsed.pos, translations: parsed.translations }];
}

/** Reverso's own headword for the written form read as a noun, adjective or adverb (étoiles gives étoile). */
function otherBase(parsed: ParsedTranslation): ParsedEntry | null {
  return entriesOf(parsed).find((entry) => entry.isBaseForm && isOtherPos(entry.pos) && entry.headword) ?? null;
}

/**
 * True when only the sentence can tell: the dictionary knows a noun (or adjective) headword, the
 * conjugator knows a verb form, and the written form itself carries no part of speech.
 */
export function needsSentence(parsed: ParsedTranslation, verb: VerbMatch | null): boolean {
  return !!verb && !parsed.pos && !!otherBase(parsed);
}

/**
 * Reverso's translation of the words around this one says which reading the sentence uses: "tu
 * portes" comes back "you wear", "les portes de la maison" comes back "doors of the house". The
 * noun reading wins when Reverso's best translation of the sentence uses one of the noun
 * headword's own translations.
 */
export function sentenceReadsAsOther(parsed: ParsedTranslation, segment: ParsedTranslation | null): boolean {
  const base = otherBase(parsed);
  const best = segment?.translations[0]?.text;
  return !!base && !!best && usesAny(best, englishWords(base));
}

/** The one-word English translations of a headword, e.g. door, gate for porte. */
function englishWords(entry: ParsedEntry): string[] {
  return entry.translations.map((t) => t.text.toLowerCase()).filter((t) => /^[a-z]{3,}$/.test(t));
}

/** True when the English text uses one of these words, or its plural (doors uses door). */
function usesAny(text: string, words: string[]): boolean {
  const tokens = text.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  return words.some((word) => tokens.some((token) => token === word || token === `${word}s` || token === `${word}es`));
}

function pick(entries: ParsedEntry[], keep: (entry: ParsedEntry, index: number) => boolean): WordTranslation[] {
  return entries.filter(keep).flatMap((entry) => entry.translations).slice(0, MAX_TRANSLATIONS);
}

/**
 * Combines Reverso's dictionary reply and its conjugator into one reading. The part of speech of
 * the written form decides; a verb form the conjugator recognises only wins when nothing says noun,
 * adjective or adverb. Every value comes from Reverso; none is guessed.
 */
export function readWord(word: string, parsed: ParsedTranslation, verb: VerbMatch | null, sentenceSaysOther: boolean): WordReading {
  const entries = entriesOf(parsed);
  const base = otherBase(parsed);
  // The written form's block mixes both readings when it has no part of speech (portes: doors, wear).
  const mixed = !!verb && !!base && !parsed.pos;
  const nounWords = base ? englishWords(base) : [];
  const readAsVerb = !!verb && !isOtherPos(parsed.pos) && !(base && sentenceSaysOther);
  if (verb && readAsVerb) {
    const written = (entries[0]?.translations ?? []).filter((t) => !mixed || !usesAny(t.text, nounWords));
    return {
      lemma: verb.table.infinitive,
      pos: 'v',
      verbForms: verb.verbForms,
      conjugation: verb.table,
      translations: [...written, ...pick(entries, (entry, i) => i > 0 && !isOtherPos(entry.pos))].slice(0, MAX_TRANSLATIONS),
      alsoVerb: null,
    };
  }
  const written = (entries[0]?.translations ?? []).filter((t) => !mixed || usesAny(t.text, nounWords));
  return {
    lemma: base && normalizeWord(base.headword) !== normalizeWord(word) ? base.headword : word,
    pos: parsed.pos ?? base?.pos ?? null,
    verbForms: [],
    conjugation: null,
    translations: [...written, ...pick(entries, (entry, i) => i > 0 && !isVerbPos(entry.pos))].slice(0, MAX_TRANSLATIONS),
    alsoVerb: verb ? { infinitive: verb.table.infinitive, verbForms: verb.verbForms } : null,
  };
}
