import { AUDIO_FORMAT_LIST, EBOOK_FORMAT_LIST, type BookFileRef } from "./book";

/** Values of the `mediaKinds` filter. `both` also counts an ebook and an audiobook kept in two records that read along. */
export const MEDIA_KIND_FILTER_VALUES = ["ebook", "audiobook", "both"] as const;
export type MediaKindFilterValue = (typeof MEDIA_KIND_FILTER_VALUES)[number];

/** Values of the `readAlongState` filter, and the state a book card shows. */
export const READ_ALONG_BOOK_STATES = ["ready", "paired", "pairable"] as const;
export type ReadAlongBookState = (typeof READ_ALONG_BOOK_STATES)[number];

/**
 * The read-along state of each book this user may open. `both` lists records whose counterpart in
 * another record is known; `pairWith` names, for each pairable book, the audiobook to pair.
 */
export type ReadAlongBookStatesResponse = {
  states: Record<number, ReadAlongBookState>;
  both: number[];
  pairWith: Record<number, number>;
};

const EBOOK_FORMATS = new Set<string>(EBOOK_FORMAT_LIST);
const AUDIO_FORMATS = new Set<string>(AUDIO_FORMAT_LIST);

type MediaFile = Pick<BookFileRef, "format" | "role">;

function hasContentFormat(files: readonly MediaFile[], formats: ReadonlySet<string>): boolean {
  return files.some((file) => (file.role === "content" || file.role === "primary") && formats.has(file.format?.toLowerCase() ?? ""));
}

/** The same format lists the `mediaKinds` filter matches, so a card mark never disagrees with it. */
export function recordMediaKinds(files: readonly MediaFile[]): { ebook: boolean; audiobook: boolean } {
  return { ebook: hasContentFormat(files, EBOOK_FORMATS), audiobook: hasContentFormat(files, AUDIO_FORMATS) };
}

/** A refresh of the read-along states as a run on the Jobs page. Only one waits while another runs. */
export const READ_ALONG_STATES_REFRESH_STATUSES = ["queued", "running", "completed", "failed"] as const;
export type ReadAlongStatesRefreshStatus = (typeof READ_ALONG_STATES_REFRESH_STATUSES)[number];

/** What asked for a refresh: the server starting, the five-minute schedule, a pair written, or a person retrying a failed one. */
export const READ_ALONG_STATES_REFRESH_TRIGGERS = ["boot", "schedule", "pair-write", "retry"] as const;
export type ReadAlongStatesRefreshTrigger = (typeof READ_ALONG_STATES_REFRESH_TRIGGERS)[number];

/** How long ended refreshes are kept. One runs every five minutes, so finished ones go after a day. */
export const READ_ALONG_STATES_REFRESH_RETENTION = {
  completedMs: 24 * 60 * 60 * 1000,
  failedMs: 30 * 24 * 60 * 60 * 1000,
} as const;

/** One try of "build read-along automatically for new pairs": it queued the read-along, or was refused with a code. */
export const READ_ALONG_AUTO_BUILD_STATUSES = ["running", "completed", "failed"] as const;
export type ReadAlongAutoBuildStatus = (typeof READ_ALONG_AUTO_BUILD_STATUSES)[number];
