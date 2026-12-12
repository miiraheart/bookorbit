import type { SeriesVolumeKind } from '@bookorbit/types';

import type { HardcoverBookSeriesRow, HardcoverContributorRow, HardcoverSeriesRecord } from './hardcover-series.client';

/** A volume as Hardcover describes it, before it meets the stored row. Unreleased books are kept. */
export interface VolumeDraft {
  hardcoverBookId: number;
  hardcoverSlug: string | null;
  position: number | null;
  label: string | null;
  kind: SeriesVolumeKind;
  coversFrom: number | null;
  coversTo: number | null;
  title: string;
  coverUrl: string | null;
  releaseDate: string | null;
  audioReleaseDate: string | null;
  asin: string | null;
  isbn13: string | null;
  narrators: string[];
  authors: string[];
}

export interface SeriesDraft {
  hardcoverSeriesId: number;
  name: string;
  isCompleted: boolean | null;
  volumes: VolumeDraft[];
  /** The series' authors: whoever writes at least a fifth of its main books, most books first, then series order. */
  authors: string[];
}

export function seriesAuthorsOf(volumes: VolumeDraft[]): string[] {
  const main = volumes.filter((volume) => volume.kind === 'main').sort((a, b) => (a.position ?? 1e9) - (b.position ?? 1e9));
  const count = new Map<string, { books: number; first: number }>();
  main.forEach((volume, index) => {
    for (const author of volume.authors) {
      const held = count.get(author);
      count.set(author, { books: (held?.books ?? 0) + 1, first: held?.first ?? index });
    }
  });
  return [...count]
    .filter(([, value]) => value.books >= Math.max(1, main.length / 5))
    .sort((a, b) => b[1].books - a[1].books || a[1].first - b[1].first)
    .slice(0, 3)
    .map(([name]) => name);
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function day(value: string | null | undefined): string | null {
  return value && DATE.test(value.slice(0, 10)) ? value.slice(0, 10) : null;
}

function names(rows: HardcoverContributorRow[] | null | undefined, role: (contribution: string) => boolean): string[] {
  const out: string[] = [];
  for (const row of rows ?? []) {
    const name = row.author?.name?.trim();
    if (name && role((row.contribution ?? '').trim().toLowerCase()) && !out.includes(name)) out.push(name);
  }
  return out;
}

/** "1-3", "1 - 3" or "1–3": the range an omnibus covers. */
export function parseRange(details: string | null, position: number | null): { from: number | null; to: number | null } {
  const match = details?.match(/^\s*(\d+(?:\.\d+)?)\s*[-–—]\s*(\d+(?:\.\d+)?)\s*$/);
  if (match) return { from: Number(match[1]), to: Number(match[2]) };
  return { from: position, to: position };
}

/**
 * A main-list row: whole positions are main books, any other position a novella (Goodreads' 0.5
 * convention), no position a companion.
 */
function kindOf(position: number | null): SeriesVolumeKind {
  if (position === null) return 'companion';
  return Number.isInteger(position) ? 'main' : 'novella';
}

/** A position Hardcover labels with words ("short story", "novella") rather than a number. */
function kindOfLabel(details: string | null): SeriesVolumeKind | null {
  const label = details?.trim();
  if (!label || /\d/.test(label)) return null;
  return /novella|short|story|stories|bonus|extra/i.test(label) ? 'novella' : 'companion';
}

function draft(row: HardcoverBookSeriesRow, omnibus: boolean): VolumeDraft | null {
  const book = row.book;
  if (!book?.id) return null;
  const position = typeof row.position === 'number' && Number.isFinite(row.position) ? Math.round(row.position * 100) / 100 : null;
  const range = omnibus ? parseRange(row.details, position) : { from: null, to: null };
  const audio = book.audio ?? [];
  const audioDates = audio
    .map((edition) => day(edition.release_date))
    .filter((value): value is string => value !== null)
    .sort();
  return {
    hardcoverBookId: book.id,
    hardcoverSlug: book.slug?.trim() || null,
    position,
    label: row.details?.trim().slice(0, 20) || (position !== null ? String(position) : null),
    kind: omnibus ? 'omnibus' : (kindOfLabel(row.details) ?? kindOf(position)),
    coversFrom: range.from,
    coversTo: range.to,
    title: (book.title ?? '').trim().slice(0, 500) || `#${book.id}`,
    coverUrl: book.image?.url ?? null,
    releaseDate: day(book.release_date),
    audioReleaseDate: audioDates[0] ?? null,
    asin: audio.find((edition) => edition.asin)?.asin?.trim() || null,
    isbn13: book.ebook?.find((edition) => edition.isbn_13)?.isbn_13 ?? null,
    narrators: names(
      audio.flatMap((edition) => edition.contributions ?? []),
      (role) => role === 'narrator' || role === 'reader',
    ),
    authors: names(book.contributions, (role) => role === '' || role === 'author'),
  };
}

export function mapSeries(record: HardcoverSeriesRecord): SeriesDraft {
  const volumes = [...record.main.map((row) => draft(row, false)), ...record.omnibus.map((row) => draft(row, true))].filter(
    (volume): volume is VolumeDraft => volume !== null,
  );
  const seen = new Set<number>();
  const unique = volumes.filter((volume) => !seen.has(volume.hardcoverBookId) && seen.add(volume.hardcoverBookId));
  return {
    hardcoverSeriesId: record.id,
    name: record.name,
    isCompleted: record.is_completed,
    volumes: unique,
    authors: seriesAuthorsOf(unique),
  };
}
