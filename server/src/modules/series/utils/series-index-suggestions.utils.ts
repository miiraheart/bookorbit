import type { SeriesIndexSuggestion, SeriesIndexSuggestionSource } from '@bookorbit/types';
import { isValidSeriesIndex } from '@bookorbit/types';

export type SeriesIndexSuggestionInput = {
  title: string | null;
  /** The book's own folder; a disc folder (`CD 01`, `Disc 2`) is no name at all. */
  folderName: string | null;
  seriesName: string;
};

export type SeriesIndexSuggestionResult = {
  suggestions: SeriesIndexSuggestion[];
  /** The series name itself carries a number ("Red Rising 5"): the membership is wrong, not the index. */
  singleVolumeName: boolean;
};

const NUMBER = String.raw`(\d{1,3}(?:\.\d{1,2})?)`;
// A letter, a further digit or a range after the number means it is not a position: 14b, 1999, 1-3.
const END = String.raw`(?![\p{L}\d]|\.\d|\s*[-\u2013]\s*\d)`;
const BOOK_WORD = String.raw`\b(?:book|volume|vol|tome|band|livre|libro|teil)\b\.?`;
const LABELLED = new RegExp(String.raw`${BOOK_WORD}\s*#?\s*${NUMBER}${END}`, 'iu');
const HASH = new RegExp(String.raw`#\s*${NUMBER}${END}`, 'u');
const BRACKETED = new RegExp(String.raw`\[\s*${NUMBER}\s*\]`, 'u');
const LEADING = new RegExp(String.raw`^${NUMBER}(?:\s*[-._]\s*|\s+)(?=\p{L})(.*)$`, 'u');
const DISC_FOLDER = /^(?:cd|disc|disk|part)\s*\d+$/i;
const NUMBERED_SERIES_NAME = /\s\d{1,3}$|\b(?:book|vol(?:ume)?|tome)\s*\d|#\d|\s\d{1,3}\s*-\s/i;
const FILLER_WORDS = new Set(['the', 'saga', 'series', 'universe', 'chronicles', 'cycle', 'trilogy']);

/**
 * Numbers a person might mean as a book's position in a series, read from its title and folder.
 * They are offered, never written: the person picks one or ignores them. Anything ambiguous yields
 * nothing, because a confident wrong suggestion costs more than a missing one.
 */
export function suggestSeriesIndexes(input: SeriesIndexSuggestionInput): SeriesIndexSuggestionResult {
  const seriesName = input.seriesName.trim();
  if (!seriesName) return { suggestions: [], singleVolumeName: false };
  if (NUMBERED_SERIES_NAME.test(seriesName)) return { suggestions: [], singleVolumeName: true };

  const found: { value: string; source: SeriesIndexSuggestionSource; evidence: string }[] = [];
  const title = input.title ?? '';
  const folder = input.folderName && !DISC_FOLDER.test(input.folderName.trim()) ? input.folderName : '';

  // A title speaks for a position only when it names the series; then each kind of number in it is read.
  const titleText = withoutSeriesName(withoutNoise(title), seriesName);
  if (containsWords(title, coreWords(seriesName)) && !namesLongerSeries(title, seriesName)) {
    const titleNumber = firstNumber(titleText, [LABELLED, HASH, BRACKETED]);
    if (titleNumber) found.push({ ...titleNumber, source: 'title' });
  }

  const folderText = withoutSeriesName(withoutNoise(folder), seriesName).trim();
  const folderNumber =
    firstNumber(folderText, [BRACKETED, LABELLED, HASH]) ??
    (hasNumber(folderText, [BRACKETED, LABELLED, HASH]) ? null : leadingFolderNumber(folderText, title));
  if (folderNumber) found.push({ ...folderNumber, source: 'folder' });

  return { suggestions: merge(found), singleVolumeName: false };
}

/** Every position one kind of number names in a text, so two different ones can be told apart. */
function matchNumbers(text: string, pattern: RegExp): { value: string; evidence: string }[] {
  const all = new RegExp(pattern.source, `${pattern.flags}g`);
  return [...text.matchAll(all)].flatMap((match) => {
    const value = match[1] && canonical(match[1]);
    return value ? [{ value, evidence: match[0].trim() }] : [];
  });
}

function hasNumber(text: string, patterns: RegExp[]): boolean {
  return patterns.some((pattern) => matchNumbers(text, pattern).length > 0);
}

/**
 * The position the first kind of number that appears names. A source naming two different positions
 * ("Book 1 & Book 2") names none, since either could be the one meant.
 */
function firstNumber(text: string, patterns: RegExp[]): { value: string; evidence: string } | null {
  for (const pattern of patterns) {
    const matches = matchNumbers(text, pattern);
    if (matches.length === 0) continue;
    return new Set(matches.map((match) => match.value)).size === 1 ? matches[0]! : null;
  }
  return null;
}

/** "07 A Crown of Swords" is book 7 only when the rest names the book; "11 22 63" is a title. */
function leadingFolderNumber(folderText: string, title: string): { value: string; evidence: string } | null {
  const match = LEADING.exec(folderText);
  if (!match?.[1]) return null;
  const titleWords = words(title);
  if (titleWords[0] && words(match[1])[0] === titleWords[0]) return null;
  const restWords = words(match[2] ?? '').slice(0, 3);
  if (restWords.length === 0 || !containsWords(title, restWords)) return null;
  const value = canonical(match[1]);
  return value ? { value, evidence: match[1] } : null;
}

function canonical(raw: string): string | null {
  const [whole = '', fraction] = raw.split('.');
  const value = `${whole.replace(/^0+(?=\d)/, '')}${fraction === undefined ? '' : `.${fraction}`}`;
  return isValidSeriesIndex(value) ? value : null;
}

function merge(found: { value: string; source: SeriesIndexSuggestionSource; evidence: string }[]): SeriesIndexSuggestion[] {
  const byValue = new Map<string, SeriesIndexSuggestion>();
  for (const item of found) {
    const existing = byValue.get(item.value);
    if (existing) {
      if (!existing.sources.includes(item.source)) existing.sources.push(item.source);
    } else {
      byValue.set(item.value, { value: item.value, sources: [item.source], evidence: item.evidence });
    }
  }
  return [...byValue.values()];
}

/** Parts that hold numbers but never a position: "(1 of 2)", "(2013)". */
function withoutNoise(text: string): string {
  return text.replace(/\(\s*\d+\s+of\s+\d+\s*\)/gi, ' ').replace(/\(\s*\d{4}\s*\)/g, ' ');
}

function withoutSeriesName(text: string, seriesName: string): string {
  const name = namePattern(seriesName);
  return name ? fold(text).replace(new RegExp(name, 'giu'), ' ') : text;
}

/** "Mistborn Era 2, Book 2" is book 2 of another series, whose name only starts with "Mistborn". */
function namesLongerSeries(title: string, seriesName: string): boolean {
  const name = namePattern(seriesName);
  return name !== '' && new RegExp(String.raw`${name}\s+(?!${BOOK_WORD})(?:\p{L}+\s+){1,2}\d{1,3}(?!\d)`, 'iu').test(fold(title));
}

function namePattern(seriesName: string): string {
  return words(seriesName)
    .map(escapeRegExp)
    .join(String.raw`[\s\p{P}]+`);
}

function containsWords(text: string, core: string[]): boolean {
  return core.length > 0 && ` ${words(text).join(' ')} `.includes(` ${core.join(' ')} `);
}

function coreWords(seriesName: string): string[] {
  return words(seriesName).filter((word) => !FILLER_WORDS.has(word));
}

function words(text: string): string[] {
  return fold(text)
    .toLowerCase()
    .split(/[^\p{L}\d]+/u)
    .filter(Boolean);
}

function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').replace(/[’‘]/g, "'");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
