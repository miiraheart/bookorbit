import type { BookRequestMediaKind, BookRequestStatus } from "./book-request";
import type { BookCard } from "./book";
import type { SeriesIndex } from "./series-index";

/** Where a series stands with its provider series: tied to one, several possible, none found, or the provider off. */
export type SeriesCatalogLinkState = "linked" | "ambiguous" | "not_found" | "disabled";

/** One provider series a name could be. */
export interface SeriesCatalogCandidate {
  id: string;
  name: string;
  booksCount: number | null;
}

/** `GET /series/:seriesId/catalog/link`. */
export interface SeriesCatalogLink {
  seriesId: number;
  seriesName: string;
  state: SeriesCatalogLinkState;
  /** Set by a person; the job never replaces it. */
  manual: boolean;
  providerSeriesId: string | null;
  candidates: SeriesCatalogCandidate[];
}

/** `PUT /series/:seriesId/catalog/link`: one of the candidates, or null when the series is not on the provider. */
export interface PickSeriesCatalogLinkPayload {
  providerSeriesId: string | null;
}

/** One series waiting for a person to pick its provider series. */
export interface SeriesCatalogReviewItem {
  seriesId: number;
  seriesName: string;
  candidates: SeriesCatalogCandidate[];
}

/** `GET /series/catalog/review?after=`: a page of series to pick, by series id. */
export interface SeriesCatalogReviewPage {
  items: SeriesCatalogReviewItem[];
  /** Pass as `after` for the next page; null on the last. */
  nextAfter: number | null;
}

export type SeriesCatalogEntryKind = "main" | "prequel" | "novella" | "companion" | "compilation" | "edition";
export type SeriesReleasePrecision = "day" | "month" | "year" | "none";

/** One book of a series as the provider lists it, whether or not a copy is owned. */
export interface SeriesCatalogEntryView {
  id: number;
  providerBookId: string;
  slug: string | null;
  title: string;
  authors: string[];
  coverUrl: string | null;
  /** One of the ISBNs the provider knows the book by. */
  isbn13: string | null;
  position: SeriesIndex | null;
  kind: SeriesCatalogEntryKind;
  releaseDate: string | null;
  releasePrecision: SeriesReleasePrecision;
}

/** `exact`: an id or an ISBN ties the copy to the book. `unconfirmed`: its title, number or folder does. */
export type SeriesOwnedMatch = "exact" | "unconfirmed";

/** A live request for the book. Someone else's carries no id: it is never named to another reader. */
export interface SeriesSlotRequest {
  mediaKind: BookRequestMediaKind;
  status: BookRequestStatus;
  requestId: number | null;
}

/**
 * Why a missing book has no Request button: `record`, a box set, another edition or an unnumbered
 * record; `position`, a place between two books, which a request cannot name yet; `held`, a copy in
 * the library that would hold the request back.
 */
export type SeriesRequestBlock = { reason: "record" | "position" } | { reason: "held"; bookId: number; title: string };

/** One place in the full series list. */
export type SeriesSlot =
  /** `read` when any owned copy is read, so an audiobook counts for the ebook shown; `otherCopyRead` leaves the shown one out. */
  | {
      kind: "owned";
      entry: SeriesCatalogEntryView;
      book: BookCard;
      otherCopies: number;
      read: boolean;
      otherCopyRead: boolean;
      match: SeriesOwnedMatch;
    }
  /** A copy in the library may be this book and may not: it is neither owned nor missing until someone looks. */
  | { kind: "check"; entry: SeriesCatalogEntryView; candidates: { bookId: number; title: string }[]; requests: SeriesSlotRequest[] }
  | { kind: "missing"; entry: SeriesCatalogEntryView; requests: SeriesSlotRequest[]; blocked: SeriesRequestBlock | null }
  | { kind: "upcoming"; entry: SeriesCatalogEntryView; requests: SeriesSlotRequest[] }
  /** A book filed in this series that the provider's list does not name. */
  | { kind: "extra"; book: BookCard };

/** Main books already out: `owned + missing + toCheck` is always `total`. */
export interface SeriesCatalogSummary {
  /** `unchecked` until the first read. */
  state: SeriesCatalogLinkState | "unchecked";
  checkedAt: string | null;
  total: number;
  owned: number;
  missing: number;
  toCheck: number;
  /** Main books, prequels and novellas named but not out, and not owned. */
  upcoming: number;
  /** Box sets, other editions and unnumbered records left out of the list unless asked for or owned. */
  hidden: number;
}

/** `GET /series/:seriesId/catalog?page&size&all`. */
export interface SeriesCatalogPage {
  summary: SeriesCatalogSummary;
  items: SeriesSlot[];
  total: number;
  /** Names the places of the list in their order. Another one than the page before had: places moved, and one may be skipped. */
  order: string;
  page: number;
  size: number;
}
