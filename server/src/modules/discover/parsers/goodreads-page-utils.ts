/** A book as one Goodreads listing page shows it. Fields the page does not carry are null. */
export interface ParsedBook {
  goodreadsId: string;
  title: string;
  authors: string[];
  coverUrl: string | null;
  description: string | null;
  avgRating: number | null;
  ratingsCount: number | null;
  publishedYear: number | null;
  /** `title` for a prize winner known by title and author only; its `goodreadsId` is then the match key. Goodreads otherwise. */
  source?: 'goodreads' | 'title';
  /** The French edition's ISBN a store listed it by, kept so a book without a Goodreads match can still be requested. */
  isbn13?: string | null;
  /** The announced day or month (`YYYY-MM-DD` or `YYYY-MM`), from a publisher source. */
  releaseDate?: string | null;
  publisher?: string | null;
}

const BOOK_ID_RE = /\/book\/show\/(\d+)/;
const COVER_SIZE_RE = /\._S[XY]\d+_(?=\.\w+$)/;
const RATING_RE = /([\d.]+)\s+avg rating\s*[-\u2014\u2013]\s*([\d,]+)\s+ratings?/;
/** Shelf pages print the label first: "avg rating 4.47 - 11,949,548 ratings". */
const RATING_LABEL_FIRST_RE = /avg rating\s+([\d.]+)\s*[-\u2014\u2013]\s*([\d,]+)\s+ratings?/;
const VOTES_RE = /([\d,]+)\s+people\s+(?:voted|read it)/;
const PUBLISHED_RE = /published\s+(\d{4})/;

export function squash(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

export function bookIdFromHref(href: string | undefined): string | null {
  return href ? (BOOK_ID_RE.exec(href)?.[1] ?? null) : null;
}

/** Covers are only taken from the image hosts of Discover's sources (Goodreads, Apple, Open Library, Google Books), over https; anything else is no cover. */
const COVER_HOST_RE =
  /(^|\.)(gr-assets|mzstatic)\.com$|^(m\.media-amazon\.com|images-na\.ssl-images-amazon\.com|images\.gr-assets\.com|covers\.openlibrary\.org|books\.google\.com|img\.livraddict\.com|nouveautes-editeurs\.bnf\.fr)$/;

export function safeCover(src: string | undefined | null): string | null {
  if (!src) return null;
  try {
    const url = new URL(src);
    return url.protocol === 'https:' && COVER_HOST_RE.test(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
}

/** The large cover Goodreads serves for the same image, as `goodreads_sync.py` does. A placeholder or a foreign host is no cover. */
export function largeCover(src: string | undefined): string | null {
  if (!src || /nophoto/i.test(src)) return null;
  return safeCover(src.replace(COVER_SIZE_RE, '._SY475_'));
}

export function parseRating(text: string): { avgRating: number | null; ratingsCount: number | null } {
  const squashed = squash(text);
  const match = RATING_RE.exec(squashed) ?? RATING_LABEL_FIRST_RE.exec(squashed);
  if (!match) return { avgRating: null, ratingsCount: null };
  const avg = Number(match[1]);
  const count = Number(match[2].replace(/,/g, ''));
  return { avgRating: Number.isFinite(avg) ? avg : null, ratingsCount: Number.isFinite(count) ? count : null };
}

/** "46,779 people voted" on a list, "29,764 people read it" on a chart. */
export function parseVotes(text: string): number | null {
  const match = VOTES_RE.exec(squash(text));
  if (!match) return null;
  const count = Number(match[1].replace(/,/g, ''));
  return Number.isFinite(count) ? count : null;
}

/** A count printed with thousands separators, such as "4,906". */
export function parseCount(text: string | undefined): number | null {
  const digits = text?.replace(/[^\d]/g, '') ?? '';
  return digits ? Number(digits) : null;
}

export function parsePublishedYear(text: string): number | null {
  const match = PUBLISHED_RE.exec(text);
  return match ? Number(match[1]) : null;
}

/** Reads a double-quoted JavaScript string body: Goodreads escapes `'`, `$` and `/`, which JSON.parse refuses. */
export function unescapeJsString(body: string): string {
  return body.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_, escaped: string) => {
    if (escaped.length === 5) return String.fromCharCode(parseInt(escaped.slice(1), 16));
    if (escaped === 'n') return '\n';
    if (escaped === 't') return '\t';
    if (escaped === 'r') return '\r';
    return escaped;
  });
}

/** Category text as printed, with typographic apostrophes and spacing folded so prize filters stay plain. */
export function foldCategory(text: string): string {
  return squash(text.normalize('NFC').replace(/[\u2018\u2019]/g, "'"));
}
