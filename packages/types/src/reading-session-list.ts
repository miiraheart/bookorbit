import type { ReadingSessionType } from "./reading-session";
import type { ReadingSessionSourceBucket } from "./reading-session-source-bucket";

/** Listening covers audiobooks and text to speech; reading is everything else. */
export const READING_SESSION_LIST_KINDS = ["read", "listen"] as const;
export type ReadingSessionListKind = (typeof READING_SESSION_LIST_KINDS)[number];

export const READING_SESSION_LIST_PAGE_SIZE_MAX = 100;

export type ReadingSessionListItem = {
  id: number;
  bookId: number;
  title: string | null;
  authors: string[];
  seriesName: string | null;
  seriesIndex: string | null;
  coverVersion: string | null;
  format: string | null;
  sessionType: ReadingSessionType;
  source: ReadingSessionSourceBucket;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  endProgress: number | null;
};

export type ReadingSessionListPage = {
  items: ReadingSessionListItem[];
  offset: number;
  limit: number;
  total: number;
};
