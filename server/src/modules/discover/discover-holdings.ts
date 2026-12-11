import type { DiscoverHoldings } from '@bookorbit/types';

const DAY = 24 * 60 * 60 * 1000;

/** Work checks a plain night may spend (Goodreads book pages and ISBN lookups), and how long a miss waits. */
export const DISCOVER_OWNERSHIP = { checksPerRun: 30, retryMissAfterMs: 30 * DAY } as const;

const EBOOK = ['epub', 'pdf', 'mobi', 'azw3', 'azw', 'fb2', 'cbz', 'cbr', 'djvu'];
const AUDIO = ['m4b', 'mp3', 'm4a', 'flac', 'ogg', 'opus', 'aac'];

/**
 * What the library holds of a book, from the files of its proven copies: the formats a reader picks
 * between (a Kobo copy made from an EPUB is not one), and whether the ebook and the audiobook are there.
 * No copy, no holdings: the card says "Not in library".
 */
export function holdingsOf(formats: readonly string[]): DiscoverHoldings | null {
  const kept = [...EBOOK, ...AUDIO].filter((format) => formats.includes(format));
  if (kept.length === 0) return null;
  return {
    formats: kept.map((format) => format.toUpperCase()),
    ebook: kept.some((format) => EBOOK.includes(format)),
    audiobook: kept.some((format) => AUDIO.includes(format)),
  };
}
