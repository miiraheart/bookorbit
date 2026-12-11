import type { DiscoverShelfPreferences } from '@bookorbit/types';

import type { ShelfInput } from './discover-shelf-input';
import { fold } from './discover-title-matcher';
import type { StoredDiscoverItem } from './discover.repository';

/** How an author is hidden: by name with no case, accents or punctuation (Discover keeps no Goodreads author ids). */
export const authorKey = (name: string) => fold(name);

/** Whether a book is one she said she is not interested in, or by an author she hid. */
export function hiddenBy(preferences: Pick<DiscoverShelfPreferences, 'hiddenBooks' | 'hiddenAuthors'>): (item: StoredDiscoverItem) => boolean {
  const books = new Set(preferences.hiddenBooks.map((entry) => entry.key));
  const authors = new Set(preferences.hiddenAuthors.map((entry) => entry.key));
  if (books.size === 0 && authors.size === 0) return () => false;
  return (item) => books.has(item.goodreadsId) || item.authors.some((name) => authors.has(authorKey(name)));
}

/**
 * A tab's books without the hidden ones, everywhere at once: every shelf, list, prize and top 10 reads
 * from here, and the rankings number what is left, so a top 10 still shows ten.
 */
export function withoutHidden(input: ShelfInput, hidden: (item: StoredDiscoverItem) => boolean): ShelfInput {
  return {
    ...input,
    entries: input.entries.filter((entry) => !hidden(entry.item)),
    items: new Map([...input.items].filter(([, item]) => !hidden(item))),
  };
}
