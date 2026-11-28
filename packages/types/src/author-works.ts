import type { GoodreadsRequests } from "./goodreads";

/** Requests made from a by-author row are filed under this provider key and the Hardcover book slug. */
export const AUTHOR_WORKS_PROVIDER_KEY = "hardcover";

/** Why the list is empty when it is: the page shows nothing rather than an error. */
export type AuthorWorksReason = "provider_disabled" | "provider_throttled" | "provider_unavailable" | "author_unresolved";

/** One work by an author as Hardcover lists it, with what this user already holds of it. */
export interface AuthorWork {
  hardcoverId: number;
  slug: string;
  title: string;
  authors: string[];
  coverUrl: string | null;
  /** Hardcover's average, 0 to 5, or null when nobody rated it. */
  rating: number | null;
  ratingCount: number;
  readers: number;
  year: number | null;
  seriesName: string | null;
  seriesPosition: number | null;
  /** Copies in the libraries this user can see; empty when the work is not owned. */
  ownedBookIds: number[];
  requests: GoodreadsRequests;
  /** Almost nobody read it: hidden until "Show all". */
  minor: boolean;
}

export interface AuthorWorksResult {
  authorId: number | null;
  authorName: string | null;
  hardcoverAuthorId: number | null;
  reason: AuthorWorksReason | null;
  /** Most read first. */
  works: AuthorWork[];
}
