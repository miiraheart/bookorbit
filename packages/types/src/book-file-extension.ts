import type { BookFileContentProblem } from "./book";

/**
 * Files named `.epub` that hold another format, renamed on disk to the extension they really
 * have. Each rename is a row in a manifest written before the file is touched, so it can be undone.
 */

/** The format a file with this problem really is; a problem with no entry cannot be fixed by a rename. */
export const CONTENT_PROBLEM_REAL_FORMAT: Partial<Record<BookFileContentProblem, "pdf" | "mobi">> = {
  pdf: "pdf",
  mobi: "mobi",
};

/** The formats a rename gives a file: a Kindle file whose header says KF8 becomes `.azw3`. */
export const BOOK_FILE_EXTENSION_TARGET_FORMATS = ["pdf", "mobi", "azw3"] as const;
export type BookFileExtensionTargetFormat = (typeof BOOK_FILE_EXTENSION_TARGET_FORMATS)[number];

/**
 * Whether a file can be renamed now. `ready` is the only one a run takes; each other names what stands
 * in the way, so the preview can say it.
 */
export const BOOK_FILE_EXTENSION_PREVIEW_STATUSES = [
  "ready",
  "target-exists",
  "library-read-only",
  "format-not-allowed",
  "file-missing",
  "in-progress",
  "not-renamable",
] as const;
export type BookFileExtensionPreviewStatus = (typeof BOOK_FILE_EXTENSION_PREVIEW_STATUSES)[number];

export interface BookFileExtensionPreviewItem {
  fileId: number;
  bookId: number;
  title: string | null;
  libraryId: number;
  libraryName: string;
  contentProblem: BookFileContentProblem;
  /** Path inside the library folder, as it is now. */
  currentRelPath: string;
  /** Path inside the library folder after the rename; null when no rename can fix the file. */
  newRelPath: string | null;
  newFormat: BookFileExtensionTargetFormat | null;
  status: BookFileExtensionPreviewStatus;
}

/** Most files one preview lists, and so one run takes; a library with more is fixed in turns. */
export const BOOK_FILE_EXTENSION_PREVIEW_LIMIT = 500;

export interface BookFileExtensionPreview {
  items: BookFileExtensionPreviewItem[];
  /** More files need a rename than the preview lists; the rest show once these are done. */
  truncated: boolean;
  totalByStatus: Record<BookFileExtensionPreviewStatus, number>;
}

/** A manifest row: `renaming` is written just before the file moves, so a crash is settled at boot. */
export const BOOK_FILE_EXTENSION_RENAME_STATUSES = ["planned", "renaming", "renamed", "skipped", "failed", "undoing", "undone"] as const;
export type BookFileExtensionRenameStatus = (typeof BOOK_FILE_EXTENSION_RENAME_STATUSES)[number];

/** Why an item of a run was skipped or failed. Stable words; the client words each one. */
export const BOOK_FILE_EXTENSION_ITEM_CODES = [
  "not-found",
  "no-access",
  "file-changed",
  "file-missing",
  "target-exists",
  "library-read-only",
  "format-not-allowed",
  "not-renamed",
  "error",
] as const;
export type BookFileExtensionItemCode = (typeof BOOK_FILE_EXTENSION_ITEM_CODES)[number];

export interface StartBookFileExtensionRun {
  fileIds: number[];
}

export interface BookFileExtensionRunStarted {
  runId: string;
  total: number;
}

export interface BookFileExtensionRenameRecord {
  id: number;
  fileId: number | null;
  bookId: number | null;
  title: string | null;
  oldRelPath: string;
  newRelPath: string;
  status: BookFileExtensionRenameStatus;
  code: BookFileExtensionItemCode | null;
  renamedAt: string | null;
  undoneAt: string | null;
}

/** One confirmed batch of renames, newest first, with what became of each file. */
export interface BookFileExtensionBatch {
  /** The confirmed batch, kept by the manifest after its run leaves the Jobs history. */
  batchId: string;
  createdAt: string;
  requestedBy: string | null;
  renamed: number;
  undone: number;
  /** Renamed files the caller may put back now: in a library they can edit, no undo waiting, none refused for good. */
  undoable: number;
  /** Whether Undo can start: at least one file is undoable. */
  canUndo: boolean;
  records: BookFileExtensionRenameRecord[];
}

export interface BookFileExtensionHistory {
  batches: BookFileExtensionBatch[];
}
