import type { DiscoverShelfPreferences } from '@bookorbit/types';

import type { ShelfInput } from './discover-shelf-input';
import type { StoredDiscoverItem } from './discover.repository';

/** A hidden entry's key is at most 300 characters; a name can grow past that once decomposed, so its key is cut there. */
const AUTHOR_KEY_LENGTH = 300;

/**
 * How an author is hidden: by name with no case, accents or punctuation (Discover keeps no Goodreads author ids).
 * Letters of every script count, so a name in Cyrillic, Greek or Japanese keeps a key of its own. Only Latin and
 * Greek accents are dropped: elsewhere a mark is part of the letter (a Hindi vowel sign, a Japanese voicing mark).
 */
export const authorKey = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/(\p{Script=Latin}|\p{Script=Greek})\p{M}+/gu, '$1')
    .normalize('NFC')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()
    .slice(0, AUTHOR_KEY_LENGTH)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trimEnd();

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
