/** The name a new Next Up queue collection is created with. The user may rename it; the queue follows its id. */
export const NEXT_UP_COLLECTION_NAME = "Next Up";
export const NEXT_UP_COLLECTION_ICON = "ListOrdered";

export const NEXT_UP_POSITIONS = ["end", "next"] as const;
export type NextUpPosition = (typeof NEXT_UP_POSITIONS)[number];

/**
 * The reading queue of the current user.
 *
 * `bookIds` holds one book per work, in queue order. `memberBookIds` adds every edition linked to a
 * queued book, so a menu on any edition of a queued work can offer to remove it.
 * `collectionId` is null until the first book is queued.
 */
export interface NextUpState {
  collectionId: number | null;
  bookIds: number[];
  memberBookIds: number[];
}

export interface NextUpReorderRequest {
  bookIds: number[];
}
