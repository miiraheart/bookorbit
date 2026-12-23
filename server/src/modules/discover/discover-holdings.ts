import { READ_ALONG_FORMAT_PRIORITY, type DiscoverHoldings } from '@bookorbit/types';

const DAY = 24 * 60 * 60 * 1000;

/**
 * Book checks after each nightly pass (Goodreads book pages and ISBN lookups), on their own allowance beside the
 * pass's cap and spaced wider than the pass; a challenge or throttle stops only the checks, until the next night.
 * A miss waits.
 */
export const DISCOVER_OWNERSHIP = {
  checksPerNight: 40,
  editionChecksPerNight: 15,
  retryMissAfterMs: 30 * DAY,
  spacingMs: 20_000,
  /** Under a day, counted from when the checks started, so a stop skips one night, not two. */
  stopMs: 18 * 60 * 60 * 1000,
} as const;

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
    readAlong: formats.includes(READ_ALONG_FORMAT_PRIORITY),
  };
}
