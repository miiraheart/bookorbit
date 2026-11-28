import { normalizeReadAlongLanguage, readAlongTitleFlags } from '@bookorbit/types';

import { titlesMatch, workTitleKeys } from './author-works-match';
import type { HardcoverAuthorBook, HardcoverAuthorContribution, HardcoverContributor } from './hardcover-author.client';

export type AuthorWorkDrop = 'no_book' | 'not_main_contributor' | 'translation' | 'anthology' | 'title_noise' | 'language' | 'duplicate_title';

export interface DroppedAuthorWork {
  title: string;
  slug: string;
  readers: number;
  reason: AuthorWorkDrop;
}

export interface FilteredAuthorWorks {
  /** One entry per work, most read first. */
  kept: HardcoverAuthorBook[];
  /** Kept works with no edition in a language this user reads the author in. */
  foreign: Set<number>;
  dropped: DroppedAuthorWork[];
}

const ANTHOLOGY_AUTHORS = 4;
const MINOR_READERS = 10;
const MINOR_SHARE = 0.002;
const TRANSLATED_AUTHOR_SHARE = 0.1;
const TITLE_NOISE =
  /\bstudy guide\b|\bsampler\b|\b(?:library|enhanced) edition\b|\bboxed set\b|\b(?:duology|quartet|quintet)\b|\bfirst (?:two|three|four) (?:volumes|books)\b|\bone-shot\b|#\s?\d/i;

export function isMainRole(role: string | null | undefined): boolean {
  return !role || role === 'Author';
}

export function mainAuthors(contributors: readonly HardcoverContributor[]): string[] {
  return [...new Set(contributors.flatMap((entry) => (entry.author && isMainRole(entry.contribution) ? [entry.author.name] : [])))];
}

export function workLanguages(book: Pick<HardcoverAuthorBook, 'languages'>): string[] {
  return [...new Set(book.languages.flatMap((entry) => normalizeReadAlongLanguage(entry.language?.code2) ?? []))];
}

function hasTranslator(book: Pick<HardcoverAuthorBook, 'contributions'>): boolean {
  return book.contributions.some((other) => other.contribution === 'Translator');
}

/**
 * An author read mostly in translation has a translator on their own works, so the credit says
 * nothing. On an author who has it on a rare record only, that record is a foreign edition filed as a book.
 */
export function writesInTranslation(entries: readonly HardcoverAuthorContribution[]): boolean {
  const own = entries.flatMap((entry) => (entry.book && isMainRole(entry.contribution) ? [entry.book] : []));
  return own.length > 0 && own.filter(hasTranslator).length / own.length >= TRANSLATED_AUTHOR_SHARE;
}

/** Why one contribution is not a book by this author worth listing, or null when it is. */
export function noiseReason(entry: HardcoverAuthorContribution, dropTranslations = true): AuthorWorkDrop | null {
  const book = entry.book;
  if (!book) return 'no_book';
  if (!isMainRole(entry.contribution)) return 'not_main_contributor';
  if (dropTranslations && hasTranslator(book)) return 'translation';
  if (book.contributions.some((other) => other.contribution === 'Editor') || mainAuthors(book.contributions).length >= ANTHOLOGY_AUTHORS) {
    return 'anthology';
  }
  if (readAlongTitleFlags({ title: book.title }, 'audio').length > 0 || TITLE_NOISE.test(book.title)) return 'title_noise';
  return null;
}

/** False for a work whose editions are all in languages this user does not read the author in; unknown languages pass. */
export function languageAllowed(book: Pick<HardcoverAuthorBook, 'languages'>, allowed: ReadonlySet<string>): boolean {
  const languages = workLanguages(book);
  return allowed.size === 0 || languages.length === 0 || languages.some((code) => allowed.has(code));
}

export function ownedLanguages(languages: readonly (string | null)[]): Set<string> {
  return new Set(languages.flatMap((language) => normalizeReadAlongLanguage(language) ?? []));
}

/** The language most of the owned books are in, or null when they do not say. */
export function preferredLanguage(languages: readonly (string | null)[]): string | null {
  const counts = new Map<string, number>();
  for (const language of languages) {
    const code = normalizeReadAlongLanguage(language);
    if (code) counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** Under ten readers, or under 0.2% of the author's most read work when that is more. */
export function isMinorWork(readers: number, topReaders: number): boolean {
  return readers < Math.max(MINOR_READERS, Math.ceil(topReaders * MINOR_SHARE));
}

/**
 * One entry per work, most read first. Hardcover keeps several records of some books: the most
 * read one stands. A work in no language this user reads is dropped when barely read, and kept
 * as `foreign` otherwise: Hardcover does not know every translation.
 */
export function filterAuthorWorks(entries: readonly HardcoverAuthorContribution[], allowed: ReadonlySet<string>): FilteredAuthorWorks {
  const kept: HardcoverAuthorBook[] = [];
  const foreign = new Set<number>();
  const dropped: DroppedAuthorWork[] = [];
  const seenIds = new Set<number>();
  const dropTranslations = !writesInTranslation(entries);
  const sorted = [...entries].sort((a, b) => (b.book?.users_count ?? 0) - (a.book?.users_count ?? 0));
  const topReaders = sorted.find((entry) => noiseReason(entry, dropTranslations) === null)?.book?.users_count ?? 0;
  for (const entry of sorted) {
    const book = entry.book;
    if (book && seenIds.has(book.id)) continue;
    if (book) seenIds.add(book.id);
    let reason = noiseReason(entry, dropTranslations);
    const isForeign = book !== null && !languageAllowed(book, allowed);
    if (!reason && isForeign && isMinorWork(book.users_count ?? 0, topReaders)) reason = 'language';
    if (!reason && book) {
      const keys = [workTitleKeys(book.title)];
      if (kept.some((other) => titlesMatch(keys, [workTitleKeys(other.title)]))) reason = 'duplicate_title';
    }
    if (reason) dropped.push({ title: book?.title ?? '', slug: book?.slug ?? '', readers: book?.users_count ?? 0, reason });
    else if (book) {
      kept.push(book);
      if (isForeign) foreign.add(book.id);
    }
  }
  return { kept, foreign, dropped };
}
