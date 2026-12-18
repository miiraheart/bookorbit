import type { DiscoverHoldings } from '@bookorbit/types';

const DAY = 24 * 60 * 60 * 1000;

/** Book checks after each pass, full ones included (Goodreads book pages and ISBN lookups), on their own allowance beside the pass's cap. A miss waits. */
export const DISCOVER_OWNERSHIP = { checksPerNight: 40, editionChecksPerNight: 15, retryMissAfterMs: 30 * DAY } as const;

const EBOOK = ['epub', 'pdf', 'mobi', 'azw3', 'azw', 'fb2', 'cbz', 'cbr', 'djvu'];
export const AUDIO_FORMATS: readonly string[] = ['m4b', 'mp3', 'm4a', 'flac', 'ogg', 'opus', 'aac'];

/**
 * What the library holds of a book, from the files of its proven copies: the formats a reader picks
 * between (a Kobo copy made from an EPUB is not one), and whether the ebook and the audiobook are there.
 * No copy, no holdings: the card says "Not in library".
 */
export function holdingsOf(formats: readonly string[]): DiscoverHoldings | null {
  const kept = [...EBOOK, ...AUDIO_FORMATS].filter((format) => formats.includes(format));
  if (kept.length === 0) return null;
  return {
    formats: kept.map((format) => format.toUpperCase()),
    ebook: kept.some((format) => EBOOK.includes(format)),
    audiobook: kept.some((format) => AUDIO_FORMATS.includes(format)),
  };
}
