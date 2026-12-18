import type { SeriesIndex } from "./series-index";

/** Where a suggested series position was read: the book's title or the name of its folder. */
export type SeriesIndexSuggestionSource = "title" | "folder";

/** One position a book's title or folder points to. Offered to a person, never written on its own. */
export interface SeriesIndexSuggestion {
  value: SeriesIndex;
  sources: SeriesIndexSuggestionSource[];
  /** The text the number was read from, as written: "Book 7", "[03.5]", "07". */
  evidence: string;
}

/** A series a book belongs to without a position, with what its title and folder suggest. */
export interface SeriesIndexMembershipSuggestions {
  seriesId: number;
  seriesName: string;
  suggestions: SeriesIndexSuggestion[];
  /** The series name itself carries a number ("Red Rising 5"), so the series, not the position, is wrong. */
  singleVolumeName: boolean;
}

/** `GET /series/index-suggestions?bookId=`: the book's series memberships that have no position. */
export interface BookSeriesIndexSuggestions {
  bookId: number;
  memberships: SeriesIndexMembershipSuggestions[];
}

/** A book in the series with no position, as the review list shows it. */
export interface SeriesUnnumberedBook {
  bookId: number;
  title: string | null;
  suggestions: SeriesIndexSuggestion[];
  singleVolumeName: boolean;
}

/** `GET /series/:seriesId/unnumbered`: the visible books of a series that have no position. */
export interface SeriesUnnumberedBooks {
  seriesId: number;
  items: SeriesUnnumberedBook[];
  /** All such books; `items` holds at most `SERIES_UNNUMBERED_LIMIT` of them, from `offset`. */
  total: number;
  /** Where this page starts, so books left unnumbered on an earlier page do not hide later ones. */
  offset: number;
}

export const SERIES_UNNUMBERED_LIMIT = 200;

/** `PATCH /series/:seriesId/members/index` body. */
export interface SetSeriesIndexesRequest {
  items: { bookId: number; seriesIndex: SeriesIndex }[];
}

/** Each book lands in exactly one list. A position is only ever written where none was set. */
export interface SetSeriesIndexesResult {
  updated: number[];
  /** The book already had a position in this series, or is no longer in it. */
  conflicts: number[];
  /** The book's series fields are locked against edits. */
  locked: number[];
  failed: number[];
}
