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

const ANTHOLOGY_AUTHORS = 4;
const MINOR_READERS = 10;
const MINOR_SHARE = 0.002;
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

/** Why one contribution is not a book by this author worth listing, or null when it is. */
export function noiseReason(entry: HardcoverAuthorContribution): AuthorWorkDrop | null {
  const book = entry.book;
  if (!book) return 'no_book';
  if (!isMainRole(entry.contribution)) return 'not_main_contributor';
  if (book.contributions.some((other) => other.contribution === 'Translator')) return 'translation';
  if (book.contributions.some((other) => other.contribution === 'Editor') || mainAuthors(book.contributions).length >= ANTHOLOGY_AUTHORS) {
    return 'anthology';
  }
  const flags = readAlongTitleFlags({ title: book.title, subtitle: book.subtitle }, 'audio');
  if (flags.length > 0 || TITLE_NOISE.test(book.title)) return 'title_noise';
  return null;
}

/** A work with no edition in a language this user reads the author in is left out; unknown languages stay. */
export function languageAllowed(book: Pick<HardcoverAuthorBook, 'languages'>, allowed: ReadonlySet<string>): boolean {
  const languages = workLanguages(book);
  return allowed.size === 0 || languages.length === 0 || languages.some((code) => allowed.has(code));
}

export function ownedLanguages(languages: readonly (string | null)[]): Set<string> {
  return new Set(languages.flatMap((language) => normalizeReadAlongLanguage(language) ?? []));
}

/** One entry per work, most read first. Hardcover keeps several records of some books: the most read one stands. */
export function filterAuthorWorks(
  entries: readonly HardcoverAuthorContribution[],
  allowed: ReadonlySet<string>,
): { kept: HardcoverAuthorBook[]; dropped: DroppedAuthorWork[] } {
  const kept: HardcoverAuthorBook[] = [];
  const dropped: DroppedAuthorWork[] = [];
  const seenIds = new Set<number>();
  const sorted = [...entries].sort((a, b) => (b.book?.users_count ?? 0) - (a.book?.users_count ?? 0));
  for (const entry of sorted) {
    const book = entry.book;
    if (book && seenIds.has(book.id)) continue;
    if (book) seenIds.add(book.id);
    let reason = noiseReason(entry);
    if (!reason && book && !languageAllowed(book, allowed)) reason = 'language';
    if (!reason && book) {
      const keys = [workTitleKeys(book.title, book.subtitle)];
      if (kept.some((other) => titlesMatch(keys, [workTitleKeys(other.title, other.subtitle)]))) reason = 'duplicate_title';
    }
    if (reason) dropped.push({ title: book?.title ?? '', slug: book?.slug ?? '', readers: book?.users_count ?? 0, reason });
    else if (book) kept.push(book);
  }
  return { kept, dropped };
}

/** Under ten readers, or under 0.2% of the author's most read work when that is more. */
export function isMinorWork(readers: number, topReaders: number): boolean {
  return readers < Math.max(MINOR_READERS, Math.ceil(topReaders * MINOR_SHARE));
}
