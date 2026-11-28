import { compareReadAlongTitles, personTokenKey, readAlongTitleKeys, type ReadAlongTitleKeys } from '../read-aloud-pairs/read-aloud-match-keys';
import type { HardcoverAuthorAlias, HardcoverAuthorBook, HardcoverOwnedBook } from './hardcover-author.client';

export interface LocalAuthorBook {
  id: number;
  title: string;
  subtitle: string | null;
  isbn13: string | null;
  language: string | null;
  hardcoverSlug: string | null;
}

export interface WorkIdentity {
  id: number;
  slug: string;
  titles: ReadAlongTitleKeys[];
  isbn13s: string[];
}

/** "Private 03 - Untouchable": a series name and number in front of the title, as some libraries file it. */
const SERIES_NUMBER_PREFIX = /^.+?\s\d{1,3}(?:\.\d)?\s+-\s+(?=\S)/;

export function sameAuthor(left: string, right: string): boolean {
  const key = personTokenKey(left);
  return key !== '' && key === personTokenKey(right);
}

/** Each spelling as given, and "First Last" for a name filed as "Last, First". */
export function authorNameVariants(names: readonly string[]): string[] {
  const variants = new Set<string>();
  for (const raw of names) {
    const name = raw.trim();
    if (!name) continue;
    variants.add(name);
    const comma = name.indexOf(',');
    if (comma > 0) variants.add(`${name.slice(comma + 1).trim()} ${name.slice(0, comma).trim()}`);
  }
  return [...variants];
}

export function workTitleKeys(title: string, subtitle?: string | null): ReadAlongTitleKeys {
  return readAlongTitleKeys(title.replace(/&/g, ' and '), subtitle);
}

export function localTitleKeys(book: Pick<LocalAuthorBook, 'title' | 'subtitle'>): ReadAlongTitleKeys[] {
  const keys = [workTitleKeys(book.title, book.subtitle)];
  const bare = book.title.replace(SERIES_NUMBER_PREFIX, '');
  if (bare !== book.title) keys.push(workTitleKeys(bare));
  return keys;
}

/** The read-along title rules, without the fuzzy tier: "Legends 1" and "Legends II" are two books. */
export function titlesMatch(left: readonly ReadAlongTitleKeys[], right: readonly ReadAlongTitleKeys[]): boolean {
  return left.some((a) =>
    right.some((b) => {
      const match = compareReadAlongTitles(a, b);
      return match === 'full' || match === 'head';
    }),
  );
}

/**
 * A work answers to its own title, to the titles of its translations and duplicate records, and
 * to the titles of its editions in the languages this user reads. Hardcover's subtitle field is
 * left out: it holds edition blurbs ("A BBC Radio 4 Full-Cast Dramatisation") more often than a subtitle.
 */
export function workIdentities(books: readonly HardcoverAuthorBook[], aliases: readonly HardcoverAuthorAlias[]): WorkIdentity[] {
  const aliasTitles = new Map<number, string[]>();
  for (const alias of aliases) {
    const canonical = alias.book?.canonical_id;
    if (!alias.book || canonical == null) continue;
    aliasTitles.set(canonical, [...(aliasTitles.get(canonical) ?? []), alias.book.title]);
  }
  return books.map((book) => {
    const others = [...(aliasTitles.get(book.id) ?? []), ...book.local.flatMap((edition) => (edition.title ? [edition.title] : []))];
    return {
      id: book.id,
      slug: book.slug,
      titles: [book.title, ...new Set(others)].map((title) => workTitleKeys(title)),
      isbn13s: [book.default_ebook_edition?.isbn_13, book.default_physical_edition?.isbn_13].filter((isbn): isbn is string => !!isbn),
    };
  });
}

/** Which work an owned ISBN or slug belongs to, as Hardcover answered for the books this user holds. */
export interface OwnedEditionIndex {
  byIsbn13: ReadonlyMap<string, number>;
  bySlug: ReadonlyMap<string, number>;
}

export function ownedEditionIndex(found: readonly HardcoverOwnedBook[]): OwnedEditionIndex {
  const byIsbn13 = new Map<string, number>();
  const bySlug = new Map<string, number>();
  for (const entry of found) {
    if (entry.isbn13) byIsbn13.set(entry.isbn13, entry.workId);
    if (entry.slug) bySlug.set(entry.slug, entry.workId);
  }
  return { byIsbn13, bySlug };
}

const NO_EDITIONS: OwnedEditionIndex = { byIsbn13: new Map(), bySlug: new Map() };

function exactWork(work: WorkIdentity, book: LocalAuthorBook, editions: OwnedEditionIndex): boolean {
  if (book.isbn13 !== null && (work.isbn13s.includes(book.isbn13) || editions.byIsbn13.get(book.isbn13) === work.id)) return true;
  return book.hardcoverSlug !== null && (work.slug === book.hardcoverSlug || editions.bySlug.get(book.hardcoverSlug) === work.id);
}

/**
 * Owned copies per work, by ISBN, Hardcover slug or title. Every way counts: a wrong ISBN on a local
 * book must not hide the work its title names, since a work wrongly shown as missing gets requested twice.
 * `unmatched` are local books no work answers to.
 */
export function matchOwnedWorks(
  works: readonly WorkIdentity[],
  books: readonly LocalAuthorBook[],
  editions: OwnedEditionIndex = NO_EDITIONS,
): { owned: Map<number, number[]>; unmatched: LocalAuthorBook[] } {
  const owned = new Map<number, number[]>();
  const unmatched: LocalAuthorBook[] = [];
  for (const book of books) {
    const keys = localTitleKeys(book);
    const hits = works.filter((work) => exactWork(work, book, editions) || titlesMatch(keys, work.titles));
    if (hits.length === 0) unmatched.push(book);
    for (const work of hits) owned.set(work.id, [...(owned.get(work.id) ?? []), book.id]);
  }
  return { owned, unmatched };
}
