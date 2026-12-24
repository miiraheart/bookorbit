import { normalizeWorkToken, type SeriesCatalogEntryKind, type SeriesIndex, type SeriesOwnedMatch } from '@bookorbit/types';

import { suggestSeriesIndexes } from '../series/utils/series-index-suggestions.utils';
import { sameFullTitle, sameWorkTitle, sharesAuthorName, workKeys, type WorkKeys } from '../work-match/work-match-keys';
import type { SameWorkMatch } from '../work-match/work-match.service';

export interface OwnershipEntry {
  id: number;
  title: string;
  authors: string[];
  position: SeriesIndex | null;
  kind: SeriesCatalogEntryKind;
}

/** A book the reader can see: filed in the series, or found elsewhere by the shared matcher. */
export interface OwnershipBook {
  bookId: number;
  title: string | null;
  subtitle: string | null;
  authors: string[];
  abridged: boolean;
  inSeries: boolean;
  /** Filed in the series as a chapter or an issue, whose number is never a volume's. */
  chapter: boolean;
  /** Its number on the series' volume line; null for a chapter, an issue or a book outside the series. */
  position: SeriesIndex | null;
  folderName: string | null;
}

export type OwnershipHit = Pick<SameWorkMatch, 'bookId' | 'matchedOn' | 'viaBookId'>;

export interface OwnedCopy {
  bookId: number;
  match: SeriesOwnedMatch;
}

export interface SeriesOwnership {
  copies: Map<number, OwnedCopy[]>;
  /** Entries no copy settles, with the books that may be them. */
  doubts: Map<number, number[]>;
}

type Claim = { entryIds: number[]; match: SeriesOwnedMatch } | { entryIds: number[]; match: null };

/** A copy that holds several books, or only some of one. */
const NOT_ONE_WHOLE_BOOK = ['omnibus', 'summary', 'part_of'];
/** Kinds listed beside a book under the same title or number, which a plain copy never stands for. */
const NOT_THE_BOOK_ITSELF: SeriesCatalogEntryKind[] = ['edition', 'compilation'];
/** Another make of the book: one a person filed in the series counts, one found elsewhere is theirs to judge. */
const ANOTHER_MAKE = ['abridged', 'dramatized'];

/**
 * Which owned books are which entries of a series, decided at read time and never stored. Each book
 * goes to one entry at most, by the first of these that speaks: the provider's id, or an ISBN beside
 * the same title (`exact`); then its title, its number in the series, and the number its title or
 * folder states (`unconfirmed`). Whatever points at more than one entry, or only half fits one, is a
 * doubt: the entry is then neither owned nor missing.
 */
export function resolveSeriesOwnership(input: {
  seriesName: string;
  entries: readonly OwnershipEntry[];
  books: readonly OwnershipBook[];
  hits: ReadonlyMap<number, readonly OwnershipHit[]>;
}): SeriesOwnership {
  const index = new EntryIndex(input.entries);
  const reasons = reasonsByBook(input.hits);
  const copies = new Map<number, OwnedCopy[]>();
  const doubts = new Map<number, number[]>();
  const claimed = new Map<number, { entryId: number; match: SeriesOwnedMatch }>();

  for (const book of input.books) {
    const claim = claimOf(book, index, reasons.get(book.bookId) ?? [], input.seriesName);
    if (claim.match !== null && claim.entryIds.length === 1) {
      const entryId = claim.entryIds[0]!;
      claimed.set(book.bookId, { entryId, match: claim.match });
      push(copies, entryId, { bookId: book.bookId, match: claim.match });
    } else {
      for (const entryId of claim.entryIds) push(doubts, entryId, book.bookId);
    }
  }

  for (const [bookId, found] of reasons) {
    if (claimed.has(bookId)) continue;
    const via = found.map((hit) => (hit.matchedOn === 'link' && hit.viaBookId !== null ? claimed.get(hit.viaBookId) : undefined)).find(Boolean);
    if (via) push(copies, via.entryId, { bookId, match: via.match });
  }

  for (const entryId of copies.keys()) doubts.delete(entryId);
  return { copies, doubts };
}

/** The entries of a series by title and by number, so each book is looked up and never compared with all of them. */
class EntryIndex {
  readonly byId = new Map<number, { entry: OwnershipEntry; keys: WorkKeys }>();
  private readonly byTitle = new Map<string, number[]>();
  private readonly byPosition = new Map<string, number>();

  constructor(entries: readonly OwnershipEntry[]) {
    for (const entry of entries) {
      const keys = workKeys({ title: entry.title, authors: entry.authors });
      this.byId.set(entry.id, { entry, keys });
      for (const title of new Set([keys.title?.full, keys.title?.head])) if (title) push(this.byTitle, title, entry.id);
      if (entry.position !== null && !NOT_THE_BOOK_ITSELF.includes(entry.kind)) this.byPosition.set(placeOf(entry.position), entry.id);
    }
  }

  titled(keys: WorkKeys): number[] {
    const found = [keys.title?.full, keys.title?.head].flatMap((title) => (title ? (this.byTitle.get(title) ?? []) : []));
    return [...new Set(found)].filter((id) => sameWorkTitle(this.byId.get(id)!.keys.title, keys.title));
  }

  at(position: SeriesIndex | null): number[] {
    const id = position === null ? undefined : this.byPosition.get(placeOf(position));
    return id === undefined ? [] : [id];
  }

  /** The books themselves when some are, over a box set or another edition of the same title. */
  preferBooks(ids: number[]): number[] {
    const books = ids.filter((id) => !NOT_THE_BOOK_ITSELF.includes(this.byId.get(id)!.entry.kind));
    return books.length > 0 ? books : ids;
  }
}

function claimOf(book: OwnershipBook, index: EntryIndex, hits: readonly (OwnershipHit & { entryId: number })[], seriesName: string): Claim {
  const direct = hits.filter((hit) => hit.matchedOn !== 'link');
  const spellings = titlesOf(book, seriesName);
  const sameTitle = (entryId: number) => spellings.some(({ keys }) => sameWorkTitle(index.byId.get(entryId)!.keys.title, keys.title));

  const sureHits = direct.filter((hit) => hit.matchedOn === 'work' || (hit.matchedOn === 'isbn' && sameTitle(hit.entryId)));
  const sure = [...new Set(sureHits.map((hit) => hit.entryId))];
  if (sure.length > 0) return settle(sure, 'exact', book, index);

  const flags = (spellings.at(-1)!.keys.edition?.flags ?? '').split(' ');
  const isWhole = !NOT_ONE_WHOLE_BOOK.some((flag) => flags.includes(flag));
  const isPlain = isWhole && (book.inSeries || !ANOTHER_MAKE.some((flag) => flags.includes(flag)));
  const doubted = direct.filter((hit) => hit.matchedOn === 'isbn').map((hit) => hit.entryId);
  for (const spelling of spellings) {
    const titled = book.inSeries ? index.titled(spelling.keys) : [...new Set(direct.map((hit) => hit.entryId))];
    const fits = titled.map((entryId) => ({ entryId, fit: titleFit(book, spelling, index.byId.get(entryId)!, seriesName) }));
    const clear = fits.filter(({ fit }) => fit === 'clear').map(({ entryId }) => entryId);
    if (isPlain && clear.length > 0) return settle(index.preferBooks(clear), 'unconfirmed', book, index);
    doubted.push(...clear, ...fits.filter(({ fit }) => fit === 'doubt').map(({ entryId }) => entryId));
  }

  const numbered = book.inSeries && !book.chapter ? numberedEntries(book, index, seriesName) : [];
  if (isWhole && numbered.length === 1) return { entryIds: numbered, match: 'unconfirmed' };
  return { entryIds: [...new Set([...doubted, ...numbered])], match: null };
}

interface TitleSpelling {
  keys: WorkKeys;
  /** The part before the colon is the series' own name, so it says nothing about which book this is. */
  headIsSeries: boolean;
}

/** The title as it stands and, for "Throne of Glass: Crown of Midnight" in that series, what follows its name first. */
function titlesOf(book: OwnershipBook, seriesName: string): TitleSpelling[] {
  const { authors, abridged } = book;
  const text = book.subtitle?.trim() ? `${book.title ?? ''}: ${book.subtitle}` : (book.title ?? '');
  const colon = text.indexOf(':');
  const headIsSeries = colon > 0 && normalizeWorkToken(text.slice(0, colon)) === normalizeWorkToken(seriesName);
  const whole = { keys: workKeys({ title: book.title, subtitle: book.subtitle, authors, abridged }), headIsSeries };
  if (!headIsSeries) return [whole];
  return [{ keys: workKeys({ title: text.slice(colon + 1), authors, abridged }), headIsSeries: false }, whole];
}

/**
 * How well a title names an entry. Filing a book in the series vouches for its whole title; elsewhere
 * an author must agree too. A title that only begins like the entry needs the number, the author and
 * the series to agree: "Dune: House Atreides" is not "Dune".
 */
function titleFit(
  book: OwnershipBook,
  { keys, headIsSeries }: TitleSpelling,
  { entry, keys: entryKeys }: { entry: OwnershipEntry; keys: WorkKeys },
  seriesName: string,
): 'clear' | 'doubt' | 'none' {
  if (!sameWorkTitle(entryKeys.title, keys.title)) return 'none';
  const authorKnown = keys.surnames.size > 0 && entryKeys.surnames.size > 0;
  if (sameFullTitle(entryKeys.title, keys.title)) {
    if (book.inSeries) return 'clear';
    if (!authorKnown) return 'doubt';
    return [...keys.surnames].some((surname) => entryKeys.surnames.has(surname)) ? 'clear' : 'none';
  }
  if (book.position !== null && (entry.position === null || placeOf(book.position) !== placeOf(entry.position))) return 'none';
  if (!authorKnown) return 'doubt';
  if (!sharesAuthorName(entry.authors, book.authors)) return 'none';
  return !headIsSeries && (book.inSeries || namesSeries(book, seriesName)) ? 'clear' : 'doubt';
}

/** One entry is the answer; several are settled by the book's own number, or doubted together. */
function settle(entryIds: number[], match: SeriesOwnedMatch, book: OwnershipBook, index: EntryIndex): Claim {
  if (entryIds.length === 1) return { entryIds, match };
  const here = index.at(book.position).filter((id) => entryIds.includes(id));
  return here.length === 1 ? { entryIds: here, match } : { entryIds, match: null };
}

function numberedEntries(book: OwnershipBook, index: EntryIndex, seriesName: string): number[] {
  if (book.position !== null) return index.at(book.position);
  const { suggestions } = suggestSeriesIndexes({ title: book.title, folderName: book.folderName, seriesName });
  return suggestions.flatMap((suggestion) => index.at(suggestion.value));
}

/** One spelling per place: a book may be filed at "01" or "1.0" where the provider says "1". */
function placeOf(position: SeriesIndex): string {
  const [whole = '', fraction = ''] = position.split('.');
  const place = whole.replace(/^0+(?=\d)/, '');
  const rest = fraction.replace(/0+$/, '');
  return rest === '' ? place : `${place}.${rest}`;
}

function namesSeries(book: OwnershipBook, seriesName: string): boolean {
  const series = normalizeWorkToken(seriesName);
  return series !== '' && normalizeWorkToken(`${book.title ?? ''} ${book.subtitle ?? ''}`).includes(series);
}

function reasonsByBook(hits: ReadonlyMap<number, readonly OwnershipHit[]>): Map<number, (OwnershipHit & { entryId: number })[]> {
  const byBook = new Map<number, (OwnershipHit & { entryId: number })[]>();
  for (const [entryId, list] of hits) for (const hit of list) push(byBook, hit.bookId, { ...hit, entryId });
  return byBook;
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}
