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
