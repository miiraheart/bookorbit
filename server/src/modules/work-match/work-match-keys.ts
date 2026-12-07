import { MetadataProviderKey, normalizeWorkToken } from '@bookorbit/types';

import { canonicalizeIsbn, normalizeIsbn } from '../book-duplicates/book-duplicate-normalize';
import { cleanReadAlongTitle, personAuthors, personSurname } from '../read-aloud-pairs/read-aloud-match-keys';

/** The `book_metadata` column that stores each provider's id for a book. */
export const PROVIDER_ID_COLUMNS = {
  [MetadataProviderKey.GOOGLE]: 'googleBooksId',
  [MetadataProviderKey.GOODREADS]: 'goodreadsId',
  [MetadataProviderKey.AMAZON]: 'amazonId',
  [MetadataProviderKey.HARDCOVER]: 'hardcoverId',
  [MetadataProviderKey.OPEN_LIBRARY]: 'openLibraryId',
  [MetadataProviderKey.ITUNES]: 'itunesId',
  [MetadataProviderKey.AUDIBLE]: 'audibleId',
  [MetadataProviderKey.LIBROFM]: 'librofmId',
  [MetadataProviderKey.KOBO]: 'koboId',
  [MetadataProviderKey.COMICVINE]: 'comicvineId',
  [MetadataProviderKey.RANOBEDB]: 'ranobedbId',
  [MetadataProviderKey.LUBIMYCZYTAC]: 'lubimyczytacId',
  [MetadataProviderKey.ALADIN]: 'aladinId',
} as const;

export type ProviderIdProvider = keyof typeof PROVIDER_ID_COLUMNS;
export type ProviderIdColumn = (typeof PROVIDER_ID_COLUMNS)[ProviderIdProvider];

export function providerIdColumn(provider: string): ProviderIdColumn | null {
  return Object.hasOwn(PROVIDER_ID_COLUMNS, provider) ? PROVIDER_ID_COLUMNS[provider as ProviderIdProvider] : null;
}

/** What is known about a work, from a request, a search result or a book on the shelf. Every field is optional. */
export interface WorkIdentityInput {
  /** ISBN-10 or ISBN-13, any spelling. Invalid ones are ignored. */
  isbns?: ReadonlyArray<string | null | undefined>;
  /** Provider ids, keyed by metadata provider (`google`, `goodreads`, `hardcover`, `openLibrary`, ...). */
  providerIds?: ReadonlyArray<{ provider: string; id: string | null | undefined }>;
  title?: string | null;
  authors?: ReadonlyArray<string> | null;
}

export interface WorkTitleKey {
  full: string;
  /** The part before ':' when the title has a subtitle, otherwise null. */
  head: string | null;
}

/** A work identity reduced to the keys two records are compared on. */
export interface WorkKeys {
  isbn13s: Set<string>;
  /** `provider:id`, the provider being a key of `PROVIDER_ID_COLUMNS`. */
  providerIds: Set<string>;
  title: WorkTitleKey | null;
  surnames: Set<string>;
}

export type WorkMatchedOn = 'isbn' | 'provider' | 'title';

function canonicalIsbn13(value: string | null | undefined): string | null {
  const normalized = normalizeIsbn(value ?? null);
  if (!normalized) return null;
  return normalized.length === 13 ? canonicalizeIsbn(null, normalized) : canonicalizeIsbn(normalized, null);
}

/** The ISBN-10 spelling of a 978 ISBN-13, for records that only store the old form. */
export function isbn13ToIsbn10(isbn13: string): string | null {
  if (!isbn13.startsWith('978')) return null;
  const body = isbn13.slice(3, 12);
  let sum = 0;
  for (let index = 0; index < 9; index += 1) sum += Number(body[index]) * (10 - index);
  const check = (11 - (sum % 11)) % 11;
  return `${body}${check === 10 ? 'X' : check}`;
}

/**
 * Lower-cased, accents and punctuation removed, with what an audiobook edition adds ("(Unabridged)",
 * bracketed notes, "Book 2") taken off. The head is what comes before a ':' subtitle.
 */
export function workTitleKey(title: string | null | undefined): WorkTitleKey | null {
  const cleaned = cleanReadAlongTitle(title ?? '');
  const full = normalizeWorkToken(cleaned);
  if (!full) return null;
  const colon = cleaned.indexOf(':');
  const head = colon > 0 ? normalizeWorkToken(cleaned.slice(0, colon)) : '';
  return { full, head: head && head !== full ? head : null };
}

/**
 * Same title, or one side's head equals the other's whole title when that other side has no
 * subtitle. Two different subtitles never match: "Dune: House Atreides" is not "Dune: House Harkonnen".
 */
export function sameWorkTitle(left: WorkTitleKey | null, right: WorkTitleKey | null): boolean {
  if (!left || !right) return false;
  if (left.full === right.full) return true;
  if (left.head && !right.head && left.head === right.full) return true;
  return Boolean(right.head && !left.head && right.head === left.full);
}

/** Family names of the people among the authors: the last word, or what precedes the comma in "Harpman, Jacqueline". */
export function authorSurnames(authors: ReadonlyArray<string> | null | undefined): Set<string> {
  return new Set(
    personAuthors([...(authors ?? [])])
      .map(personSurname)
      .filter((surname): surname is string => Boolean(surname)),
  );
}

export function workKeys(input: WorkIdentityInput): WorkKeys {
  const isbn13s = new Set((input.isbns ?? []).map(canonicalIsbn13).filter((isbn): isbn is string => isbn !== null));
  const providerIds = new Set<string>();
  for (const { provider, id } of input.providerIds ?? []) {
    const trimmed = id?.trim();
    if (trimmed && providerIdColumn(provider)) providerIds.add(`${provider}:${trimmed}`);
  }
  return { isbn13s, providerIds, title: workTitleKey(input.title), surnames: authorSurnames(input.authors) };
}

/** Folds several identities of one work (a request and the book it was asked from) into one. */
export function mergeWorkKeys(base: WorkKeys, extra: WorkKeys): WorkKeys {
  return {
    isbn13s: new Set([...base.isbn13s, ...extra.isbn13s]),
    providerIds: new Set([...base.providerIds, ...extra.providerIds]),
    title: base.title ?? extra.title,
    surnames: new Set([...base.surnames, ...extra.surnames]),
  };
}

function shares(left: Set<string>, right: Set<string>): boolean {
  for (const value of left) if (right.has(value)) return true;
  return false;
}

/**
 * Why two records are the same work, strongest reason first, or null when they are not known to be.
 * A shared ISBN or provider id settles it; otherwise the titles must agree and at least one author
 * surname must be shared, which survives "TRN Harpman" against "Jacqueline Harpman".
 */
export function compareWorkKeys(left: WorkKeys, right: WorkKeys): WorkMatchedOn | null {
  if (shares(left.isbn13s, right.isbn13s)) return 'isbn';
  if (shares(left.providerIds, right.providerIds)) return 'provider';
  if (sameWorkTitle(left.title, right.title) && shares(left.surnames, right.surnames)) return 'title';
  return null;
}

/** What the SQL candidate probe looks up for a set of identities: every ISBN spelling, provider column values and surnames. */
export interface WorkProbe {
  isbn13s: string[];
  isbn10s: string[];
  providerIds: Map<ProviderIdColumn, string[]>;
  surnames: string[];
}

export function workProbe(keys: ReadonlyArray<WorkKeys>): WorkProbe {
  const isbn13s = new Set<string>();
  const providerIds = new Map<ProviderIdColumn, Set<string>>();
  const surnames = new Set<string>();
  for (const key of keys) {
    key.isbn13s.forEach((isbn) => isbn13s.add(isbn));
    for (const entry of key.providerIds) {
      const separator = entry.indexOf(':');
      const column = providerIdColumn(entry.slice(0, separator));
      if (column) providerIds.set(column, (providerIds.get(column) ?? new Set()).add(entry.slice(separator + 1)));
    }
    // Only an identity with a title can match on title, so only its surnames are worth a probe.
    if (key.title) key.surnames.forEach((surname) => surnames.add(surname));
  }
  return {
    isbn13s: [...isbn13s],
    isbn10s: [...isbn13s].map(isbn13ToIsbn10).filter((isbn): isbn is string => isbn !== null),
    providerIds: new Map([...providerIds].map(([column, ids]) => [column, [...ids]])),
    surnames: [...surnames],
  };
}
