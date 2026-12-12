import {
  BOOK_REQUEST_FORMATS_BY_MEDIA_KIND,
  isAudioFormat,
  type BookRequestMediaKind,
  type BookRequestStatus,
  type SeriesFormatChip,
  type SeriesFormatState,
  type SeriesProgress,
  type SeriesReadState,
  type SeriesVolumeRow,
} from '@bookorbit/types';

import type { VolumeRow } from './series-catalog.repository';
import { sameWorkTitle, workTitleKey } from '../work-match/work-match-keys';
import { titleSimilarity } from './series-match';

export interface BookFacts {
  formats: string[];
  status: string | null;
  /** When she last read in it: finished, or last status change. */
  activityAt: Date | null;
}

export interface RequestFacts {
  id: number;
  title: string;
  mediaKind: BookRequestMediaKind;
  status: BookRequestStatus;
  seriesName: string | null;
  seriesIndex: number | null;
}

export interface ShelfFacts {
  title: string;
  goodreadsId: string | null;
  isbn13: string | null;
  shelves: string[];
}

export interface WatchFacts {
  watchId: number;
  formats: BookRequestMediaKind[];
}

export interface SeriesStateInput {
  seriesName: string;
  volumes: VolumeRow[];
  links: Map<number, number[]>;
  books: Map<number, BookFacts>;
  requests: RequestFacts[];
  shelf: ShelfFacts[];
  /** Audiobook book id to the ebook book id it is paired with for read-along. */
  pairs: Map<number, number>;
  watches: Map<number, WatchFacts>;
  /** Volumes she marked read that are not in the library. */
  markedRead: ReadonlySet<number>;
  today: string;
  totalOverride: number | null;
}

/**
 * The same book by title: series tags such as "(Red Rising Saga, #2)", "Book 2" and "A Novel" are
 * set aside, then the whole titles must agree. "Golden Son" is never "Red Rising".
 */
export function sameTitle(left: string | null, right: string | null): boolean {
  return sameWorkTitle(workTitleKey(withoutSeriesTag(left)), workTitleKey(withoutSeriesTag(right)));
}

/** Goodreads writes the series into the title: "Golden Son (Red Rising Saga, #2)". */
const SERIES_TAG = /\s*\([^()]*#\s*\d+(?:\.\d+)?(?:\s*-\s*\d+)?\)\s*$/;

function withoutSeriesTag(title: string | null): string | null {
  return title ? title.replace(SERIES_TAG, '').trim() || title : title;
}

const DOWNLOADING: ReadonlySet<string> = new Set(['searching', 'grabbed', 'downloading', 'importing', 'needs_review']);
const REQUESTED: ReadonlySet<string> = new Set(['pending', 'approved']);
const EBOOK_FORMATS: ReadonlySet<string> = new Set(BOOK_REQUEST_FORMATS_BY_MEDIA_KIND.ebook.map((format) => format.toLowerCase()));

/** Main books and novellas: Mira counts both toward a complete series. Omnibuses and companions do not. */
export function countsTowardComplete(volume: Pick<VolumeRow, 'kind' | 'hidden'>): boolean {
  return !volume.hidden && (volume.kind === 'main' || volume.kind === 'novella');
}

function hasMedium(formats: string[], kind: BookRequestMediaKind): boolean {
  return formats.some((format) => (kind === 'audiobook' ? isAudioFormat(format) : EBOOK_FORMATS.has(format.toLowerCase())));
}

function readState(
  volume: VolumeRow,
  bookIds: number[],
  input: SeriesStateInput,
): { read: SeriesReadState; source: 'bookorbit' | 'goodreads' | null } {
  const statuses = bookIds.map((id) => input.books.get(id)?.status ?? null);
  if (statuses.some((status) => status === 'read' || status === 'skimmed')) return { read: 'read', source: 'bookorbit' };
  if (statuses.some((status) => status === 'reading' || status === 'rereading')) return { read: 'reading', source: 'bookorbit' };
  if (input.markedRead.has(volume.id)) return { read: 'read', source: 'bookorbit' };
  const shelfItem = input.shelf.find(
    (item) =>
      (volume.goodreadsId && item.goodreadsId === volume.goodreadsId) ||
      (volume.isbn13 && item.isbn13 === volume.isbn13) ||
      sameTitle(item.title, volume.title),
  );
  if (shelfItem?.shelves.includes('read')) return { read: 'read', source: 'goodreads' };
  if (shelfItem?.shelves.includes('currently-reading')) return { read: 'reading', source: 'goodreads' };
  return { read: 'unread', source: null };
}

function requestFor(volume: VolumeRow, kind: BookRequestMediaKind, input: SeriesStateInput): RequestFacts | null {
  return (
    input.requests.find(
      (request) =>
        request.mediaKind === kind &&
        (sameTitle(request.title, volume.title) ||
          (request.seriesIndex !== null &&
            volume.position !== null &&
            request.seriesIndex === volume.position &&
            titleSimilarity(request.seriesName, input.seriesName) >= 0.8)),
    ) ?? null
  );
}

function releaseState(date: string | null, released: boolean, today: string): SeriesFormatState {
  if (date) return date <= today ? 'out' : 'dated';
  return released ? 'out' : 'announced';
}

function chip(
  volume: VolumeRow,
  kind: BookRequestMediaKind,
  bookIds: number[],
  coveredBy: string | null,
  released: boolean,
  input: SeriesStateInput,
): SeriesFormatChip {
  const releaseDate = kind === 'audiobook' ? (volume.audioReleaseDate ?? volume.releaseDate) : volume.releaseDate;
  const base = { bookId: null, requestId: null, requestStatus: null, releaseDate, coveredBy: null };
  const owner = bookIds.find((id) => hasMedium(input.books.get(id)?.formats ?? [], kind));
  if (owner !== undefined) return { ...base, state: 'owned', bookId: owner };
  if (coveredBy) return { ...base, state: 'covered', coveredBy };
  const request = requestFor(volume, kind, input);
  if (request && DOWNLOADING.has(request.status)) return { ...base, state: 'downloading', requestId: request.id, requestStatus: request.status };
  if (request && REQUESTED.has(request.status)) return { ...base, state: 'requested', requestId: request.id, requestStatus: request.status };
  if (input.watches.get(volume.id)?.formats.includes(kind)) return { ...base, state: 'watching' };
  return { ...base, state: releaseState(releaseDate, released, input.today) };
}

/** The omnibus she owns that holds this position, by its label. */
function coveringOmnibus(volume: VolumeRow, owned: VolumeRow[]): string | null {
  if (volume.kind === 'omnibus' || volume.position === null) return null;
  const omnibus = owned.find(
    (candidate) =>
      candidate.kind === 'omnibus' &&
      candidate.coversFrom !== null &&
      candidate.coversTo !== null &&
      volume.position! >= candidate.coversFrom &&
      volume.position! <= candidate.coversTo,
  );
  return omnibus ? (omnibus.label ?? omnibus.title) : null;
}

/**
 * Every volume's chips, worked out from what is stored: what was read (BookOrbit first, then the
 * Goodreads shelf), what is owned in each format, asked for, followed, out, dated or announced.
 * Nothing here is stored; it is read fresh each time.
 */
export function buildVolumeRows(input: SeriesStateInput): SeriesVolumeRow[] {
  const ownedVolumes = input.volumes.filter((volume) => (input.links.get(volume.id) ?? []).length > 0);
  // A volume with no date counts as out when a later one is already out: old books often lack dates.
  const lastOut = Math.max(
    -Infinity,
    ...input.volumes
      .filter((volume) => volume.releaseDate && volume.releaseDate <= input.today && volume.position !== null)
      .map((volume) => volume.position!),
  );
  return input.volumes.map((volume) => {
    const bookIds = input.links.get(volume.id) ?? [];
    const coveredBy = coveringOmnibus(volume, ownedVolumes);
    const released = volume.position !== null && volume.position <= lastOut;
    const read = readState(volume, bookIds, input);
    const ebook = chip(volume, 'ebook', bookIds, coveredBy, released, input);
    const audiobook = chip(volume, 'audiobook', bookIds, coveredBy, released, input);
    const readAlong =
      ebook.state === 'owned' &&
      audiobook.state === 'owned' &&
      (audiobook.bookId === ebook.bookId || input.pairs.get(audiobook.bookId!) === ebook.bookId);
    return {
      id: volume.id,
      position: volume.position,
      label: volume.label,
      kind: volume.kind,
      coversFrom: volume.coversFrom,
      coversTo: volume.coversTo,
      title: volume.title,
      coverUrl: volume.coverUrl,
      releaseDate: volume.releaseDate,
      audioReleaseDate: volume.audioReleaseDate,
      narrators: volume.narrators,
      hardcoverBookId: volume.hardcoverBookId,
      hardcoverSlug: volume.hardcoverSlug,
      isbn13: volume.isbn13,
      source: volume.source,
      pinned: volume.pinned,
      hidden: volume.hidden,
      read: read.read,
      readSource: read.source,
      ebook,
      audiobook,
      readAlong,
      bookIds,
      watchId: input.watches.get(volume.id)?.watchId ?? null,
    };
  });
}

const HAVE: ReadonlySet<SeriesFormatState> = new Set(['owned', 'covered']);

export function progressOf(rows: SeriesVolumeRow[], totalOverride: number | null): SeriesProgress {
  const counted = rows.filter(countsTowardComplete);
  return {
    total: totalOverride ?? counted.length,
    read: counted.filter((row) => row.read === 'read').length,
    ebook: counted.filter((row) => HAVE.has(row.ebook.state)).length,
    audiobook: counted.filter((row) => HAVE.has(row.audiobook.state)).length,
  };
}

/** A main volume placed before the first one (position 0, as Wheel of Time's New Spring): read when she likes. */
export function isPrequel(row: Pick<SeriesVolumeRow, 'kind' | 'position'>): boolean {
  return row.kind === 'main' && row.position !== null && row.position < 1;
}

/** A volume read when she likes, never pushed as next: a prequel, or a novella she does not have. */
export function isOptional(row: SeriesVolumeRow): boolean {
  const owned = HAVE.has(row.ebook.state) || HAVE.has(row.audiobook.state);
  return isPrequel(row) || (row.kind === 'novella' && !owned);
}

/**
 * What she reads next, in this order among the volumes that count: the first unread one after the
 * furthest she has read, optional ones (a prequel, a novella she does not have) passed over while a
 * main volume remains. With nothing read yet, the first unread one, except a prequel when she
 * already owns a later main volume. With nothing unread after her furthest read one, the first main
 * volume she skipped. Novellas still count toward complete.
 */
export function nextToRead(rows: SeriesVolumeRow[]): SeriesVolumeRow | null {
  const counted = rows.filter(countsTowardComplete);
  const unread = (row: SeriesVolumeRow) => row.read !== 'read';
  const furthest = counted.map((row) => row.read).lastIndexOf('read');
  if (furthest >= 0) {
    const after = counted.slice(furthest + 1).filter(unread);
    return after.find((row) => !isOptional(row)) ?? after[0] ?? counted.find((row) => unread(row) && row.kind === 'main' && !isPrequel(row)) ?? null;
  }
  const ownsLater = counted.some((row) => !isPrequel(row) && row.kind === 'main' && (HAVE.has(row.ebook.state) || HAVE.has(row.audiobook.state)));
  return counted.find((row) => unread(row) && !(ownsLater && isPrequel(row))) ?? null;
}

/** Unread volumes behind the furthest one she read that are optional: shown as "skipped, optional". */
export function skippedOptional(rows: SeriesVolumeRow[]): Set<number> {
  const counted = rows.filter(countsTowardComplete);
  const furthest = counted.map((row) => row.read).lastIndexOf('read');
  return new Set(
    counted
      .slice(0, Math.max(0, furthest))
      .filter((row) => row.read !== 'read' && (row.kind === 'novella' || isPrequel(row)))
      .map((row) => row.id),
  );
}

/** "publication" lists by release date, dateless last; "series" by position. A custom order lists its ids first. */
export function orderRows(rows: SeriesVolumeRow[], order: 'series' | 'publication' | number[]): SeriesVolumeRow[] {
  if (order === 'series') return rows;
  if (order === 'publication') {
    return [...rows].sort((a, b) => (a.releaseDate ?? '9999').localeCompare(b.releaseDate ?? '9999') || (a.position ?? 1e9) - (b.position ?? 1e9));
  }
  const rank = new Map(order.map((id, index) => [id, index]));
  return [...rows].sort((a, b) => (rank.get(a.id) ?? 1e9 + (a.position ?? 0)) - (rank.get(b.id) ?? 1e9 + (b.position ?? 0)));
}
