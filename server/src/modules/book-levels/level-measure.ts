import type { CefrLevel } from '@bookorbit/types';

/**
 * Measurer version 1: a port of `book-level.py` (raw_tokens, band, measure) that gives the same numbers
 * on the same text and word list, unrounded. Its known faults (curly apostrophes, invisible characters)
 * are kept on purpose; version 2 fixes them and re-measures once.
 */
export const LEVEL_MEASURER_VERSION = 1;

const WORD = /[A-Za-zÀ-ÖØ-öø-ÿŒœÆæ]+(?:[’'][A-Za-zÀ-ÖØ-öø-ÿŒœÆæ]+)*/gu;
const ELISION = /^(?:l|d|j|n|s|c|m|t|qu|jusqu|lorsqu|puisqu|quoiqu)[’']/iu;
const SENTENCE_END = /[.!?…]+/u;
/** The characters Python's `str.split()` splits on (`str.isspace`), which differ from JS's `\s`. */
const PYTHON_SPACE = new Set([
  0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x1c, 0x1d, 0x1e, 0x1f, 0x20, 0x85, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007,
  0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000,
]);

/** How many pieces Python's `text.split()` gives, without building them. */
function pythonWordCount(text: string): number {
  let count = 0;
  let inWord = false;
  for (const char of text) {
    const space = PYTHON_SPACE.has(char.codePointAt(0)!);
    if (!space && !inWord) count++;
    inWord = !space;
  }
  return count;
}
const UPPER_FIRST = /^\p{Lu}/u;
const NAME = '\u0000name';
const UNKNOWN_RANK = 10 ** 9;
const MIN_WORDS = 1500;
const WORDS_PER_PAGE = 250;

/** What a book's text gives the measure: its words with their counts, case kept, and sentence lengths. */
export interface LevelProfile {
  words: number;
  /** Each token as written (case kept), and how many times it occurs. */
  tokens: Map<string, number>;
  sentenceWords: number;
  sentences: number;
}

export interface LevelWordList {
  forms: ReadonlyMap<string, string>;
  lemmas: ReadonlyMap<string, { rank: number }>;
}

export type LevelMeasure =
  | { outcome: 'too-little-text'; words: number }
  | {
      outcome: 'measured';
      words: number;
      lemmas: number;
      /** Lemmas needed to know 95% and 98% of the running words, in steps of 250; null past 30000. */
      n95: number | null;
      n98: number | null;
      /** Percent of running words known with the 8000 most frequent lemmas. */
      cov8k: number;
      unknownPerPage: number;
      sentenceMean: number;
      pages: number;
      cefr: CefrLevel;
    };

/** The word tokens of a text, each stripped of its leading elisions (l’, qu’, jusqu’…), as Python does. */
export function rawTokens(text: string): string[] {
  const tokens: string[] = [];
  for (const match of text.matchAll(WORD)) {
    let word = match[0];
    for (let elision = ELISION.exec(word); elision; elision = ELISION.exec(word)) word = word.slice(elision[0].length);
    if (word) tokens.push(word);
  }
  return tokens;
}

export function profileText(text: string): LevelProfile {
  const tokens = new Map<string, number>();
  const raw = rawTokens(text);
  for (const token of raw) tokens.set(token, (tokens.get(token) ?? 0) + 1);
  let sentenceWords = 0;
  let sentences = 0;
  for (const sentence of text.split(SENTENCE_END)) {
    if (pythonWordCount(sentence) <= 1) continue;
    const length = rawTokens(sentence).length;
    if (length === 0) continue;
    sentenceWords += length;
    sentences++;
  }
  return { words: raw.length, tokens, sentenceWords, sentences };
}

/** The band from N95: up to 3000 B1, 5000 B1+, 8000 B2, 12000 B2+, then C1; never reaching 95% is C1+. */
export function levelBand(n95: number | null): CefrLevel {
  if (n95 === null) return 'C1+';
  if (n95 <= 3000) return 'B1';
  if (n95 <= 5000) return 'B1+';
  if (n95 <= 8000) return 'B2';
  if (n95 <= 12000) return 'B2+';
  return 'C1';
}

export function measureProfile(profile: LevelProfile, list: LevelWordList): LevelMeasure {
  const n = profile.words;
  if (n < MIN_WORDS) return { outcome: 'too-little-text', words: n };

  const lowerCounts = new Map<string, number>();
  for (const [token, count] of profile.tokens) {
    const lower = token.toLowerCase();
    lowerCounts.set(lower, (lowerCounts.get(lower) ?? 0) + count);
  }
  // A word written with a capital at least 80% of the time, whose lemma the list does not know, is a name: known.
  const names = new Set<string>();
  for (const [token, count] of profile.tokens) {
    if (!UPPER_FIRST.test(token)) continue;
    const lower = token.toLowerCase();
    const all = lowerCounts.get(lower)!;
    if (all && count / all >= 0.8 && !list.lemmas.has(list.forms.get(lower) ?? lower)) names.add(lower);
  }

  const lemmaCounts = new Map<string, number>();
  for (const [token, count] of profile.tokens) {
    const lower = token.toLowerCase();
    const key = names.has(lower) ? NAME : (list.forms.get(lower) ?? lower);
    lemmaCounts.set(key, (lemmaCounts.get(key) ?? 0) + count);
  }

  const byRank = new Map<number, number>();
  for (const [lemma, count] of lemmaCounts) {
    if (lemma === NAME) continue;
    const rank = list.lemmas.get(lemma)?.rank ?? UNKNOWN_RANK;
    byRank.set(rank, (byRank.get(rank) ?? 0) + count);
  }
  const ranks = [...byRank.keys()].sort((a, b) => a - b);
  let known = lemmaCounts.get(NAME) ?? 0;
  let next = 0;
  const coverageAt = (top: number) => {
    while (next < ranks.length && ranks[next]! <= top) known += byRank.get(ranks[next++]!)!;
    return (100.0 * known) / n;
  };

  let n95: number | null = null;
  let n98: number | null = null;
  let cov8k: number | null = null;
  for (let top = 500; top <= 30000; top += 250) {
    const coverage = coverageAt(top);
    if (top === 8000) cov8k = coverage;
    if (n95 === null && coverage >= 95.0) n95 = top;
    if (n98 === null && coverage >= 98.0) n98 = top;
    if (n95 !== null && n98 !== null && cov8k !== null) break;
  }
  cov8k ??= coverageAt(8000);

  return {
    outcome: 'measured',
    words: n,
    lemmas: lemmaCounts.size,
    n95,
    n98,
    cov8k,
    unknownPerPage: ((100.0 - cov8k) / 100.0) * WORDS_PER_PAGE,
    sentenceMean: profile.sentences ? profile.sentenceWords / profile.sentences : 0.0,
    pages: n / WORDS_PER_PAGE,
    cefr: levelBand(n95),
  };
}
