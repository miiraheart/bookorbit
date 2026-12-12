import { GOODREADS_OWN_SOURCE_ID, type DiscoverGenreTab, type GoodreadsShelfItem } from '@bookorbit/types';

import type { StoredDiscoverItem } from './discover.repository';
import type { LibraryRead } from './discover-user.repository';

const SERIES_RE = /\(([^()#]+?),?\s*#(\d+(?:\.\d+)?)\)\s*$/;

/** Names compared loosely: no accents, case, punctuation or leading article. */
export function foldName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/^(the|le|la|les|l) /, '')
    .trim();
}

/** "Fourth Wing (The Empyrean, #1)" reads as series "empyrean", volume 1. */
export function seriesOf(title: string): { name: string; index: number } | null {
  const match = SERIES_RE.exec(title);
  if (!match) return null;
  const index = Number(match[2]);
  const name = foldName(match[1]);
  return name && Number.isFinite(index) ? { name, index } : null;
}

export interface TasteAnchor {
  goodreadsId: string | null;
  title: string;
  authors: string[];
  series: { name: string; index: number } | null;
}

/** Her reading, folded once per page: authors and series she knows, books she read, and recent favourites. */
export interface Taste {
  authorWeights: Map<string, number>;
  /** The highest volume she read per series. */
  seriesRead: Map<string, number>;
  readGoodreadsIds: Set<string>;
  readBookIds: Set<number>;
  tabWeights: Map<DiscoverGenreTab, number>;
  /** Her most recent reads rated 4 or 5 on Goodreads, newest first. */
  anchors: TasteAnchor[];
  /**
   * The next volume of each series she has started, from the series catalogue (series ids and
   * Hardcover volumes, novellas and prequels already placed), by folded series name. When it knows a
   * series, it decides "next" for that series instead of the numbers in Goodreads titles.
   */
  seriesNext: Map<string, SeriesNextVolume>;
}

/** The catalogue's next volume of one of her series. */
export interface SeriesNextVolume {
  seriesId: number;
  position: number | null;
  title: string;
  isbn13: string | null;
}

type ShelfItem = Partial<GoodreadsShelfItem & { source: string }>;

function addWeight(map: Map<string, number>, key: string, weight: number) {
  if (key) map.set(key, (map.get(key) ?? 0) + weight);
}

function noteSeries(map: Map<string, number>, series: { name: string; index: number } | null) {
  if (series && series.index > (map.get(series.name) ?? 0)) map.set(series.name, series.index);
}

/** Read shelf items count once; a 4 or 5 star rating counts three times for the author. */
export function buildTaste(
  snapshot: Record<string, unknown> | null,
  library: readonly LibraryRead[],
  tabScores: ReadonlyMap<DiscoverGenreTab, number>,
  catalogueNext: readonly ({ seriesName: string } & SeriesNextVolume)[] = [],
): Taste {
  const items = (Array.isArray(snapshot?.items) ? snapshot.items : []) as ShelfItem[];
  const authorWeights = new Map<string, number>();
  const seriesRead = new Map<string, number>();
  const readGoodreadsIds = new Set<string>();
  const readBookIds = new Set<number>(library.filter((book) => book.status === 'read').map((book) => book.bookId));
  const anchors: (TasteAnchor & { readAt: string })[] = [];
  for (const item of items) {
    if ((item.source ?? GOODREADS_OWN_SOURCE_ID) !== GOODREADS_OWN_SOURCE_ID || !item.shelves?.includes('read') || !item.title) continue;
    if (item.goodreadsId) readGoodreadsIds.add(item.goodreadsId);
    const loved = (item.rating ?? 0) >= 4;
    for (const author of item.authors ?? []) addWeight(authorWeights, foldName(author), loved ? 3 : 1);
    const series = seriesOf(item.title);
    noteSeries(seriesRead, series);
    if (loved)
      anchors.push({ goodreadsId: item.goodreadsId ?? null, title: item.title, authors: item.authors ?? [], series, readAt: item.readAt ?? '' });
  }
  for (const book of library) {
    for (const author of book.authors) addWeight(authorWeights, foldName(author), 1);
    const index = book.seriesIndex ? Number(book.seriesIndex) : NaN;
    if (book.status === 'read' && book.seriesName && Number.isFinite(index)) noteSeries(seriesRead, { name: foldName(book.seriesName), index });
  }
  anchors.sort((a, b) => b.readAt.localeCompare(a.readAt));
  const top = Math.max(1, ...tabScores.values());
  const tabWeights = new Map([...tabScores].map(([tab, score]) => [tab, score / top]));
  return {
    authorWeights,
    seriesRead,
    readGoodreadsIds,
    readBookIds,
    tabWeights,
    anchors: anchors.map((anchor) => ({ goodreadsId: anchor.goodreadsId, title: anchor.title, authors: anchor.authors, series: anchor.series })),
    seriesNext: new Map(catalogueNext.map(({ seriesName, ...next }) => [foldName(seriesName), next])),
  };
}

export function isRead(taste: Taste, item: StoredDiscoverItem): boolean {
  return taste.readGoodreadsIds.has(item.goodreadsId);
}

function authorWeight(taste: Taste, item: StoredDiscoverItem): number {
  return Math.max(0, ...item.authors.map((author) => taste.authorWeights.get(foldName(author)) ?? 0));
}

/** The title without its "(Series, #n)" tag, folded. */
function bareTitle(title: string): string {
  return foldName(title.replace(SERIES_RE, ''));
}

/**
 * The next volume of a series she started: the catalogue's next volume when it knows the series
 * (same position, or same title), else the volume after the last one she read by the title numbers.
 */
function isNextVolume(taste: Taste, item: StoredDiscoverItem): boolean {
  const series = seriesOf(item.title);
  if (!series) return false;
  const next = taste.seriesNext.get(series.name);
  if (next) return (next.position !== null && next.position === series.index) || bareTitle(item.title) === bareTitle(next.title);
  const read = taste.seriesRead.get(series.name);
  return read !== undefined && series.index > read && series.index <= Math.floor(read) + 1;
}

/** Overlap with her authors (rated ones weigh more), started series and favourite genres. Zero means no overlap. */
export function tasteScore(taste: Taste, item: StoredDiscoverItem): number {
  const genres = item.genreTabs.reduce((sum, tab) => sum + (taste.tabWeights.get(tab) ?? 0), 0);
  return 3 * authorWeight(taste, item) + (isNextVolume(taste, item) ? 4 : 0) + genres;
}

/** Books of the pool she has not read, best overlap first; a tie goes to the more rated book. */
export function forYou(taste: Taste, pool: readonly StoredDiscoverItem[]): StoredDiscoverItem[] {
  return pool
    .filter((item) => !isRead(taste, item))
    .map((item) => ({ item, score: tasteScore(taste, item) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || (b.item.ratingsCount ?? 0) - (a.item.ratingsCount ?? 0))
    .map((entry) => entry.item);
}

/** The next volume of each series she started, from the books Discover knows. */
export function nextInSeries(taste: Taste, pool: readonly StoredDiscoverItem[]): StoredDiscoverItem[] {
  const best = new Map<string, StoredDiscoverItem>();
  for (const item of pool) {
    if (isRead(taste, item) || !isNextVolume(taste, item)) continue;
    const name = seriesOf(item.title)!.name;
    const held = best.get(name);
    if (!held || seriesOf(item.title)!.index < seriesOf(held.title)!.index) best.set(name, item);
  }
  return [...best.values()];
}

export interface BecauseYouRead {
  /** Books really linked to it: the next volume of its series, then the same author's other books. */
  linked: StoredDiscoverItem[];
  /** Its main genre (the one she reads most among its genres), when Discover stores the book. */
  genre: DiscoverGenreTab | null;
  /** Chart books of its genres, most rated first: only a genre match, never called a link. */
  sameGenre: StoredDiscoverItem[];
}

/** For one favourite read: what is really linked to it, and apart from that, chart books of its genres. */
export function becauseYouRead(taste: Taste, anchor: TasteAnchor, pool: readonly StoredDiscoverItem[], charted: ReadonlySet<number>): BecauseYouRead {
  const authors = new Set(anchor.authors.map(foldName));
  const own = pool.find((item) => item.goodreadsId === anchor.goodreadsId);
  const genres = new Set(own?.genreTabs ?? []);
  const unread = pool.filter((item) => item.goodreadsId !== anchor.goodreadsId && !isRead(taste, item));
  const sameAuthor = unread.filter((item) => item.authors.some((author) => authors.has(foldName(author))));
  const nextVolume = unread.filter((item) => {
    const series = seriesOf(item.title);
    return anchor.series && series?.name === anchor.series.name && series.index > anchor.series.index && series.index <= anchor.series.index + 1;
  });
  const sameGenre = unread
    .filter((item) => charted.has(item.id) && item.genreTabs.some((tab) => genres.has(tab)))
    .sort((a, b) => (b.ratingsCount ?? 0) - (a.ratingsCount ?? 0));
  const linked = [...new Map([...nextVolume, ...sameAuthor].map((item) => [item.id, item])).values()];
  const genre = [...genres].sort((a, b) => (taste.tabWeights.get(b) ?? 0) - (taste.tabWeights.get(a) ?? 0))[0] ?? null;
  return { linked, genre, sameGenre: sameGenre.filter((item) => !linked.includes(item)) };
}
