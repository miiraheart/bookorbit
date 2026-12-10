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
}

const BOOK_ID_RE = /\/book\/show\/(\d+)/;
const COVER_SIZE_RE = /\._S[XY]\d+_(?=\.\w+$)/;
const RATING_RE = /([\d.]+)\s+avg rating\s*[-\u2014\u2013]\s*([\d,]+)\s+ratings?/;
const PUBLISHED_RE = /published\s+(\d{4})/;

export function squash(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

export function bookIdFromHref(href: string | undefined): string | null {
  return href ? (BOOK_ID_RE.exec(href)?.[1] ?? null) : null;
}

/** The large cover Goodreads serves for the same image, as `goodreads_sync.py` does. A placeholder is no cover. */
export function largeCover(src: string | undefined): string | null {
  if (!src || /nophoto/i.test(src)) return null;
  return src.replace(COVER_SIZE_RE, '._SY475_');
}

export function parseRating(text: string): { avgRating: number | null; ratingsCount: number | null } {
  const match = RATING_RE.exec(squash(text));
  if (!match) return { avgRating: null, ratingsCount: null };
  const avg = Number(match[1]);
  const count = Number(match[2].replace(/,/g, ''));
  return { avgRating: Number.isFinite(avg) ? avg : null, ratingsCount: Number.isFinite(count) ? count : null };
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
