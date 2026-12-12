import type { BookRequestMediaKind, BookRequestStatus } from "./book-request";

/**
 * A series as a catalogue: every volume, owned or not, announced or out, with what the reader has
 * read and owns of each. Volumes come from Hardcover (and Audnexus for audio dates); a person's
 * fixes are pinned and never overwritten by a refresh.
 */
export const SERIES_VOLUME_KINDS = ["main", "novella", "omnibus", "companion"] as const;
export type SeriesVolumeKind = (typeof SERIES_VOLUME_KINDS)[number];

export const SERIES_VOLUME_SOURCES = ["hardcover", "audnexus", "goodreads", "manual"] as const;
export type SeriesVolumeSource = (typeof SERIES_VOLUME_SOURCES)[number];

export type SeriesReadState = "read" | "reading" | "unread";

/**
 * What the reader has of one format of a volume, best first: on the shelf, on its way, asked for,
 * followed, out but not owned, dated, only announced.
 */
export const SERIES_FORMAT_STATES = ["owned", "covered", "downloading", "requested", "watching", "out", "dated", "announced"] as const;
export type SeriesFormatState = (typeof SERIES_FORMAT_STATES)[number];

export interface SeriesFormatChip {
  state: SeriesFormatState;
  /** The library book that holds it, when owned. */
  bookId: number | null;
  /** The request following it, when requested or downloading. */
  requestId: number | null;
  requestStatus: BookRequestStatus | null;
  /** Release date of this format, when known. */
  releaseDate: string | null;
  /** The omnibus volume that holds it, for `covered`. */
  coveredBy: string | null;
}

export interface SeriesVolumeRow {
  id: number;
  position: number | null;
  /** The position as written: "1", "0.5", "1-3". */
  label: string | null;
  kind: SeriesVolumeKind;
  coversFrom: number | null;
  coversTo: number | null;
  title: string;
  coverUrl: string | null;
  releaseDate: string | null;
  audioReleaseDate: string | null;
  narrators: string[];
  hardcoverBookId: number | null;
  /** Hardcover's slug for the book: the id requests and metadata use for Hardcover. */
  hardcoverSlug: string | null;
  isbn13: string | null;
  source: SeriesVolumeSource;
  pinned: boolean;
  hidden: boolean;
  read: SeriesReadState;
  /** Where the read state came from: BookOrbit's own progress or the Goodreads shelf. */
  readSource: "bookorbit" | "goodreads" | null;
  ebook: SeriesFormatChip;
  audiobook: SeriesFormatChip;
  /** Both formats owned and paired for read-along. */
  readAlong: boolean;
  /** Library books linked to this volume. */
  bookIds: number[];
  /** A followed volume: the watch that follows it. */
  watchId: number | null;
}

export interface SeriesProgress {
  /** Main volumes, novellas included: Mira counts them toward complete. */
  total: number;
  read: number;
  ebook: number;
  audiobook: number;
}

export interface SeriesTimeline {
  seriesId: number;
  name: string;
  authors: string[];
  hardcoverSeriesId: number | null;
  hardcoverUrl: string | null;
  isCompleted: boolean | null;
  lastCheckedAt: string | null;
  totalOverride: number | null;
  progress: SeriesProgress;
  /** The next volume to read, in the chosen order. */
  nextVolumeId: number | null;
  /** Optional volumes (novellas, a prequel) she passed while reading on: shown as skipped, optional. */
  skippedVolumeIds: number[];
  /** Other library series linked to the same Hardcover series, which she can merge into this one. */
  siblings: { id: number; name: string }[];
  volumes: SeriesVolumeRow[];
  orders: SeriesReadingOrderSummary[];
  /** The order the volumes are listed in. */
  orderKey: string;
  follow: SeriesFollowSummary | null;
  pendingMatches: number;
}

export interface SeriesReadingOrderSummary {
  /** "series", "publication" or "custom:<id>". */
  key: string;
  name: string;
  custom: boolean;
}

export interface SeriesFollowSummary {
  watchId: number;
  formats: BookRequestMediaKind[];
  scope: WatchScope;
  includeMissing: boolean;
  alertBelowWish: boolean;
  cutoffTiers: Partial<Record<BookRequestMediaKind, number | null>>;
  patienceDays: number | null;
}

export type WatchScope = "alerts" | "download";

/** A volume and a library book that may be the same, waiting for a person to confirm. */
export interface SeriesMatchCandidate {
  id: number;
  seriesId: number;
  seriesName: string;
  volumeId: number;
  volumeLabel: string | null;
  volumeTitle: string;
  bookId: number;
  bookTitle: string;
  score: number;
  reason: string;
}

/** The fixes a person can make; each one is pinned. */
export interface UpdateSeriesVolumePayload {
  position?: number | null;
  label?: string | null;
  kind?: SeriesVolumeKind;
  coversFrom?: number | null;
  coversTo?: number | null;
  title?: string;
  hidden?: boolean;
  releaseDate?: string | null;
}

export interface AddSeriesVolumePayload {
  title: string;
  position: number | null;
  label?: string | null;
  kind: SeriesVolumeKind;
  releaseDate?: string | null;
}

export interface UpdateSeriesCatalogPayload {
  hardcoverSeriesId?: number | null;
  isCompleted?: boolean | null;
  totalOverride?: number | null;
}

export interface SeriesRefreshResult {
  seriesId: number;
  linked: boolean;
  volumes: number;
  added: number;
  matched: number;
  queued: number;
  reason: string | null;
}

/** One Goodreads shelf item the read backfill would act on. */
export interface ReadBackfillChange {
  bookId: number;
  title: string;
  goodreadsShelf: "read" | "currently-reading";
  from: string;
  to: "read" | "reading";
  finishedAt: string | null;
  matchedBy: "goodreads_id" | "isbn13";
}

export interface ReadBackfillReport {
  dryRun: boolean;
  shelfItems: number;
  matched: number;
  changes: ReadBackfillChange[];
  /** Already read or reading, or set by hand to something the shelf would not raise. */
  unchanged: number;
  unmatched: number;
}

/** "My series": each series the reader has touched, in exactly one bucket. */
export const MY_SERIES_BUCKETS = ["upNextOwned", "upNextMissing", "caughtUp", "stalled", "notStarted", "finished"] as const;
export type MySeriesBucket = (typeof MY_SERIES_BUCKETS)[number];

export interface MySeriesNext {
  volumeId: number;
  position: number | null;
  hardcoverSlug: string | null;
  isbn13: string | null;
  label: string | null;
  title: string;
  bookId: number | null;
  coverBookId: number | null;
  coverUrl: string | null;
  releaseDate: string | null;
  /** The format of the owned copy that can be opened now. */
  formats: BookRequestMediaKind[];
}

export interface MySeriesRow {
  seriesId: number;
  /** Every library series this row stands for: two local series that are one Hardcover series show as one row. */
  seriesIds: number[];
  name: string;
  authors: string[];
  /** The cover: her first owned volume, else the next volume's catalogue cover. */
  coverBookId: number | null;
  coverUrl: string | null;
  bucket: MySeriesBucket;
  progress: SeriesProgress;
  next: MySeriesNext | null;
  lastActivityAt: string | null;
  followed: boolean;
}

export interface MySeriesResponse {
  counts: Record<MySeriesBucket, number>;
  rows: MySeriesRow[];
}

/** The strip on a book's page: where the book sits in its series and what comes next. */
export interface BookSeriesStrip {
  seriesId: number;
  name: string;
  position: string | null;
  total: number;
  next: MySeriesNext | null;
  nextState: SeriesFormatState | null;
  tiles: { volumeId: number; label: string | null; title: string; owned: boolean; read: SeriesReadState; current: boolean }[];
}

export const SERIES_STALLED_DAYS_DEFAULT = 183;

/** A reader's series settings: when a series counts as stalled, and when the weekly digest comes. */
export interface SeriesSettings {
  /** Days without reading in a series, with unread books on the shelf, before it counts as stalled. */
  stalledDays: number;
  digestEnabled: boolean;
  /** 0 is Sunday, as in JavaScript dates. */
  digestDay: number;
  /** Hour of the day, server time. */
  digestHour: number;
  /**
   * Keep marking books from her Goodreads shelves after the first catch-up: null until she has
   * confirmed that catch-up once, then on until she turns it off.
   */
  readSync: boolean | null;
}

/** One status the Goodreads read sync changed, for the list of what it did. */
export interface ReadSyncChange {
  bookId: number;
  title: string;
  from: string;
  to: "read" | "reading";
  at: string;
  /** The first catch-up she confirmed, or a later sync on its own. */
  origin: "catch-up" | "sync";
}

export interface ReadSyncState {
  enabled: boolean | null;
  /** Newest first, at most 200. */
  changes: ReadSyncChange[];
}

export const DEFAULT_SERIES_SETTINGS: SeriesSettings = { stalledDays: SERIES_STALLED_DAYS_DEFAULT, digestEnabled: true, digestDay: 0, digestHour: 9, readSync: null };
