import type { BookCard } from "./book";
import type { GroupRule, SortSpec } from "./query";

/** `queue` is the one Up next per reader: it mirrors the Next Up queue and adds wanted rows and notes. */
export const PLAYLIST_KINDS = ["manual", "smart", "queue"] as const;
export type PlaylistKind = (typeof PLAYLIST_KINDS)[number];

/** How a row opens: its best format (`auto`: pair, then audiobook, then ebook) or one the user picked. */
export const PLAYLIST_FORMATS = ["auto", "ebook", "audiobook", "pair"] as const;
export type PlaylistFormat = (typeof PLAYLIST_FORMATS)[number];

/** Which books a capped smart playlist keeps. */
export const PLAYLIST_LIMIT_PICKS = ["order", "random", "oldest", "shortest"] as const;
export type PlaylistLimitPick = (typeof PLAYLIST_LIMIT_PICKS)[number];

export const PLAYLIST_ITEM_SORTS = ["manual", "title", "author", "series", "added", "length", "releaseDate", "progress"] as const;
export type PlaylistItemSort = (typeof PLAYLIST_ITEM_SORTS)[number];

export const PLAYLIST_IMPORT_FORMATS = ["csv", "goodreads", "cbl"] as const;
export type PlaylistImportFormat = (typeof PLAYLIST_IMPORT_FORMATS)[number];

export const PLAYLIST_EXPORT_FORMATS = ["csv", "goodreads", "cbl", "json"] as const;
export type PlaylistExportFormat = (typeof PLAYLIST_EXPORT_FORMATS)[number];

export const PLAYLIST_NAME_MAX_LENGTH = 120;
export const PLAYLIST_NOTE_MAX_LENGTH = 2000;
export const PLAYLIST_MAX_ITEMS = 2000;
/** "Next 10": the first entries of the Up next queue, shown on the Playlists page and on Home. */
export const UP_NEXT_PREVIEW_COUNT = 10;

export type PlaylistSummary = {
  id: number;
  name: string;
  description: string | null;
  icon: string | null;
  color: string | null;
  kind: PlaylistKind;
  coverMode: "mosaic" | "custom";
  /** 0 when there is no uploaded cover. */
  coverVersion: number;
  /** Up to four books for the mosaic cover, in list order. */
  coverBookIds: number[];
  itemCount: number;
  finishedCount: number;
  /** Audio length of the rows that have audio, in seconds. */
  totalSeconds: number;
  targetDate: string | null;
  pinnedHome: boolean;
  pinnedSidebar: boolean;
  pinOrder: number;
  archived: boolean;
  displayOrder: number;
  updatedAt: string;
};

export type PlaylistDetail = PlaylistSummary & {
  filter: GroupRule | null;
  sort: SortSpec[];
  limitCount: number | null;
  limitMinutes: number | null;
  limitPick: PlaylistLimitPick;
};

export type PlaylistWanted = {
  title: string;
  author: string | null;
  isbn: string | null;
  requestId: number | null;
  requestStatus: string | null;
};

export type PlaylistItemView = {
  /** Null for the rows of a smart playlist, which are computed, not stored. */
  id: number | null;
  position: number;
  bookId: number | null;
  format: PlaylistFormat;
  label: string | null;
  note: string | null;
  dueDate: string | null;
  addedAt: string | null;
  book: BookCard | null;
  wanted: PlaylistWanted | null;
  /** Summed audio length when the book has audio. */
  durationSeconds: number | null;
  hasEbook: boolean;
  hasAudio: boolean;
  finished: boolean;
};

export type PlaylistItemsResponse = {
  playlist: PlaylistDetail;
  items: PlaylistItemView[];
};

export type PlaylistAddRequest = {
  bookIds: number[];
  /** Where the books go, in the order given: the end (default), the start, or before this 1-based position. */
  at?: "end" | "start" | number;
  /** Books not in the library yet: kept as wanted rows at the end, never requested on their own. */
  wanted?: Array<{ title: string; author?: string | null; isbn?: string | null }>;
};

export type PlaylistAddResult = { added: number; skipped: number };

export type PlaylistBookIndex = {
  playlists: Array<{ id: number; name: string }>;
  books: Record<number, number[]>;
};

export type UpNextHistoryEntry = { bookId: number; title: string | null; finishedAt: string };

export type UpNextResponse = PlaylistItemsResponse & {
  /** The book being read or listened to right now, queued or not. */
  now: PlaylistItemView | null;
  history: UpNextHistoryEntry[];
};

export const UP_NEXT_FILL_MODES = ["append", "replace"] as const;
export type UpNextFillMode = (typeof UP_NEXT_FILL_MODES)[number];

export type UpNextFillRequest = { source: "playlist" | "series"; id: number; mode: UpNextFillMode };

export type PlaylistImportCandidate = { bookId: number; title: string | null; authors: string[] };

export type PlaylistImportRow = {
  index: number;
  title: string;
  author: string | null;
  isbn: string | null;
  label: string | null;
  /** Normalised isbn or "title|author": the key a fix is remembered under. */
  sourceKey: string;
  status: "matched" | "remembered" | "unmatched";
  bookId: number | null;
  candidates: PlaylistImportCandidate[];
};

export type PlaylistImportPreview = { name: string; rows: PlaylistImportRow[] };

export type PlaylistImportConfirm = {
  name: string;
  description?: string | null;
  /** Rows left without a book become wanted rows. */
  rows: Array<{ title: string; author: string | null; isbn: string | null; label: string | null; bookId: number | null; sourceKey: string; remember: boolean }>;
};
