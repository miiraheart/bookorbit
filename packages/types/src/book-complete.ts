import type { BookRequestMediaKind, BookRequestStatus } from "./book-request";

/**
 * Asking for many books at once, and asking for a book "complete": its ebook and its audiobook,
 * linked as editions, paired, and made into a read-along. Both are stored, so a restart picks up
 * where it stopped.
 */
export const BULK_REQUEST_ACTIONS = ["ebook", "audiobook", "both", "complete"] as const;
export type BulkRequestAction = (typeof BULK_REQUEST_ACTIONS)[number];

/** How many books one bulk submission may hold. A page of a list, not the whole list. */
export const MAX_BULK_REQUEST_ITEMS = 100;

/**
 * The `errorCode` of a "complete" refused up front: its last steps pair the books and build the
 * read-along, which this account may not do, so it would never finish. Plain requests stay open to it.
 */
export const GET_COMPLETE_NEEDS_READ_ALONG_ERROR_CODE = "GET_COMPLETE_NEEDS_READ_ALONG";

/** Where one format lands and what it prefers, as picked on the form the books were chosen from. */
export interface BulkRequestDestination {
  targetLibraryId?: number;
  targetFolderId?: number;
  preferredFormats?: string[];
}

/** One book of a bulk submission, described the way its own Request button would describe it. */
export interface BulkRequestItemPayload {
  /** The caller's own key for the card, echoed back so the sheet can find it. */
  key: string;
  title: string;
  subtitle?: string;
  authors?: string[];
  seriesName?: string;
  seriesIndex?: number;
  isbn10?: string;
  isbn13?: string;
  publishedYear?: number;
  language?: string;
  coverUrl?: string;
  providerKey?: string;
  providerId?: string;
  /** A book already on the shelf the request is made from, as its page's button does. */
  targetBookId?: number;
  /** Per format; a format left out lands where the instance default puts it. */
  destinations?: Partial<Record<BookRequestMediaKind, BulkRequestDestination>>;
}

/** A format of one picked book already on the shelf: it is not asked for, and "complete" links the book with it. */
export interface BulkRequestPreviewCopy {
  key: string;
  title: string;
  mediaKind: BookRequestMediaKind;
  bookId: number;
  /** False when the copy only may be this book (same title and author), so a person should look. */
  certain: boolean;
}

/** What a bulk request would do, read before anything is sent, for the confirm dialog. */
export interface BulkRequestPreview {
  books: number;
  formats: BookRequestMediaKind[];
  /** The account's requests skip approval, so they go straight to search and download. */
  autoApproved: boolean;
  /** Formats that would be asked for. */
  toRequest: number;
  /** Formats somebody already asked for: not asked again, and not joined. */
  alreadyAsked: number;
  /** Formats already on the shelf (`certain`), or that may be (not `certain`): neither is asked for, and a "complete" links only a certain copy. */
  onShelf: BulkRequestPreviewCopy[];
}

export interface CreateBulkRequestPayload {
  action: BulkRequestAction;
  items: BulkRequestItemPayload[];
}

/** Why one half of a book was not asked for. */
/** `cancelled`: the batch was cancelled from the Jobs area before this book was reached. */
export const BULK_SKIP_REASONS = ["owned", "possiblyOwned", "requested", "selfServeLimit", "cancelled"] as const;
export type BulkSkipReason = (typeof BULK_SKIP_REASONS)[number];

export interface BulkRequestHalfResult {
  mediaKind: BookRequestMediaKind;
  outcome: "requested" | "skipped" | "failed";
  reason: BulkSkipReason | null;
  /** The request it made or found, when there is one. */
  requestId: number | null;
  /** True when that request is one the viewer may open. */
  requestVisible: boolean;
  /** The book that made it a skip, when a copy is on the shelf. */
  bookId: number | null;
  /** A failure's own words. */
  message: string | null;
}

/**
 * A batch as a run on the Jobs page. `failed`: stopped early at the self-serve limit. `cancelled`: a
 * person cancelled it; books already asked for keep their requests.
 */
export const BULK_BATCH_STATUSES = ["queued", "running", "completed", "failed", "cancelled"] as const;
export type BulkBatchStatus = (typeof BULK_BATCH_STATUSES)[number];

export const BULK_ITEM_STATUSES = ["queued", "running", "done"] as const;
export type BulkItemStatus = (typeof BULK_ITEM_STATUSES)[number];

/** A half as the sheet reads it: what the run did, and where its request stands now. */
export interface BulkRequestHalfState extends BulkRequestHalfResult {
  /** The request's status when the batch was read; null without a request the viewer may open. */
  requestStatus: BookRequestStatus | null;
}

export interface BulkRequestItemState {
  key: string;
  title: string;
  status: BulkItemStatus;
  halves: BulkRequestHalfState[];
  /** The "complete" tracker the item started, for that action. */
  completionId: number | null;
}

export interface BulkRequestBatch {
  id: number;
  action: BulkRequestAction;
  createdAt: string;
  items: BulkRequestItemState[];
  /** Set when the batch stopped before its end, such as at the self-serve request limit. */
  stoppedReason: BulkSkipReason | null;
}

/** Where one book's "complete" stands. Terminal: ready, attention, failed, cancelled (stopped by a person; its requests stay). */
export const BOOK_COMPLETION_STATES = ["waiting", "linking", "pairing", "building", "review", "ready", "attention", "failed", "cancelled"] as const;
export type BookCompletionState = (typeof BOOK_COMPLETION_STATES)[number];

export const BOOK_COMPLETION_TERMINAL_STATES: readonly BookCompletionState[] = ["ready", "attention", "failed", "cancelled"];

export const READ_ALONG_PROGRESS = ["none", "queued", "building", "review", "ready", "failed"] as const;
export type ReadAlongProgress = (typeof READ_ALONG_PROGRESS)[number];

export interface BookCompletionHalf {
  requestId: number | null;
  /** The request's status, or null where the book was already on the shelf. */
  status: BookRequestStatus | null;
  bookId: number | null;
}

/**
 * Why a "complete" stopped. Codes, so the page can say it in the reader's language: a request that
 * failed or was cancelled, editions that import pairing refused to link (`NOT_LINKED_*`), a pair
 * or a read-along that could not be made.
 */
export interface BookCompletion {
  id: number;
  title: string;
  state: BookCompletionState;
  ebook: BookCompletionHalf;
  audiobook: BookCompletionHalf;
  paired: boolean;
  readAlong: ReadAlongProgress;
  readAlongJobId: string | null;
  reason: string | null;
  updatedAt: string;
}
