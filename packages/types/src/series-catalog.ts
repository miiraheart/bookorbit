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
