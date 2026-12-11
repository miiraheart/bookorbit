import type { DiscoverHoldings } from '@bookorbit/types';

const DAY = 24 * 60 * 60 * 1000;

/**
 * Book checks, in their own nightly slot (and after a full pass), on their own allowance: autocomplete lookups for
 * ownership, Goodreads book pages only for the edition language of French prize books. Spaced wider than the pass;
 * a challenge stops only the checks, for a day. A miss waits.
 */
export const DISCOVER_OWNERSHIP = { checksPerNight: 40, editionChecksPerNight: 15, retryMissAfterMs: 30 * DAY, spacingMs: 20_000 } as const;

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
