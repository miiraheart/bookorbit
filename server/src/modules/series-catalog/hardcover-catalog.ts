import { parseSeriesIndex, type SeriesIndex } from '@bookorbit/types';

import { mainAuthors, type HardcoverContributor } from '../../common/utils/hardcover-credits.utils';

/** One book row of a Hardcover series, as the catalogue query asks for it. */
export interface HardcoverSeriesBookRow {
  position: number | null;
  details: string | null;
  featured: boolean | null;
  compilation: boolean | null;
  book: {
    id: number;
    slug: string | null;
    title: string | null;
    release_date: string | null;
    release_year: number | null;
    users_count: number | null;
    canonical_id: number | null;
    is_partial_book: boolean | null;
    book_category_id: number | null;
    image: { url: string | null } | null;
    contributions: HardcoverContributor[] | null;
    default_ebook_edition: { isbn_13: string | null } | null;
    default_physical_edition: { isbn_13: string | null } | null;
  };
}

/** One Hardcover series as the catalogue query answers it. */
export interface HardcoverSeriesAnswer {
  id: number;
  name: string;
  slug: string | null;
  books_count: number | null;
  primary_books_count: number | null;
  is_completed: boolean | null;
  canonical_id: number | null;
  book_series: HardcoverSeriesBookRow[];
}

export type CatalogEntryKind = 'main' | 'prequel' | 'novella' | 'companion' | 'compilation' | 'edition';
export type ReleasePrecision = 'day' | 'month' | 'year' | 'none';

/** One book of a series as the catalogue keeps it. */
export interface CatalogEntryDraft {
  providerBookId: string;
  providerSlug: string | null;
  title: string;
  authors: string[];
  coverUrl: string | null;
  isbn13s: string[];
  position: SeriesIndex | null;
  kind: CatalogEntryKind;
  releaseDate: string | null;
  releasePrecision: ReleasePrecision;
  released: boolean;
}

export type HardcoverSeriesPick =
  { state: 'linked'; series: HardcoverSeriesAnswer } | { state: 'ambiguous'; candidates: number[] } | { state: 'not_found' };

/**
 * The series a name stands for. Hardcover also answers with stub series that point to the real one
 * through `canonical_id`; those are set aside. Two real series left is no answer: a person picks.
 */
export function pickHardcoverSeries(candidates: readonly HardcoverSeriesAnswer[]): HardcoverSeriesPick {
  const real = candidates.filter((series) => series.canonical_id === null);
  if (real.length === 1) return { state: 'linked', series: real[0]! };
  if (real.length > 1) return { state: 'ambiguous', candidates: real.map((series) => series.id) };
  return { state: 'not_found' };
}

/** What a stored date says: a first of January is a year, a first of the month a month. */
export function releasePrecisionOf(date: string | null): ReleasePrecision {
  if (!date) return 'none';
  if (date.endsWith('-01-01')) return 'year';
  return date.endsWith('-01') ? 'month' : 'day';
}

/** Out once the last day its date could mean has passed: a year-only date counts after 31 December. */
export function isReleased(date: string | null, precision: ReleasePrecision, today: Date): boolean {
  if (!date || precision === 'none') return false;
  const [year, month] = date.split('-').map(Number) as [number, number];
  const lastDay =
    precision === 'year'
      ? new Date(Date.UTC(year, 11, 31))
      : precision === 'month'
        ? new Date(Date.UTC(year, month, 0))
        : new Date(`${date}T00:00:00Z`);
  return lastDay.getTime() <= today.getTime();
}

const ISBN_13 = /^97[89]\d{10}$/;

function isbn13sOf(book: HardcoverSeriesBookRow['book']): string[] {
  const isbns = [book.default_ebook_edition?.isbn_13, book.default_physical_edition?.isbn_13];
  return [...new Set(isbns.filter((isbn): isbn is string => !!isbn && ISBN_13.test(isbn)))];
}

function normalisedTitle(title: string | null): string {
  return (title ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * The books of a series, one entry each. Records that are another book's edition or translation
 * (`canonical_id`) and split parts are left out; at one position the most read record stands for the
 * book, and box sets are kept apart as compilations. Below the first main number is a prequel, a
 * fraction a novella (or an edition when it carries a main book's title), no number a companion.
 */
export function toCatalogEntries(series: HardcoverSeriesAnswer, today: Date): CatalogEntryDraft[] {
  const rows = series.book_series.filter((row) => row.book.canonical_id === null && row.book.is_partial_book !== true);
  const compilations = rows.filter((row) => row.compilation === true);
  const byPosition = new Map<string, HardcoverSeriesBookRow>();
  const unnumbered: HardcoverSeriesBookRow[] = [];
  for (const row of rows.filter((candidate) => candidate.compilation !== true)) {
    const position = row.position === null ? null : parseSeriesIndex(row.position);
    if (position === null) {
      unnumbered.push(row);
      continue;
    }
    const kept = byPosition.get(position);
    if (!kept || (row.book.users_count ?? 0) > (kept.book.users_count ?? 0)) byPosition.set(position, row);
  }

  const wholes = [...byPosition.keys()].filter((position) => !position.includes('.')).map(Number);
  const firstMain = wholes.some((position) => position >= 1) ? 1 : Math.min(...wholes);
  const mainTitles = new Set(
    [...byPosition]
      .filter(([position]) => !position.includes('.') && Number(position) >= firstMain)
      .map(([, row]) => normalisedTitle(row.book.title)),
  );

  const entry = (row: HardcoverSeriesBookRow, position: SeriesIndex | null, kind: CatalogEntryKind): CatalogEntryDraft => {
    const precision = releasePrecisionOf(row.book.release_date);
    return {
      providerBookId: String(row.book.id),
      providerSlug: row.book.slug,
      title: row.book.title?.trim() || `#${row.book.id}`,
      authors: mainAuthors(row.book.contributions ?? []),
      coverUrl: row.book.image?.url ?? null,
      isbn13s: isbn13sOf(row.book),
      position,
      kind,
      releaseDate: row.book.release_date,
      releasePrecision: precision,
      released: isReleased(row.book.release_date, precision, today),
    };
  };

  const numbered = [...byPosition].map(([position, row]) => {
    const value = Number(position);
    if (value < firstMain) return entry(row, position, 'prequel');
    if (!position.includes('.')) return entry(row, position, 'main');
    return entry(row, position, mainTitles.has(normalisedTitle(row.book.title)) ? 'edition' : 'novella');
  });
  const ordered = numbered.sort((a, b) => Number(a.position) - Number(b.position));
  const drafts = [
    ...ordered,
    ...compilations.map((row) => entry(row, row.position === null ? null : parseSeriesIndex(row.position), 'compilation')),
    ...unnumbered.map((row) => entry(row, null, 'companion')),
  ];
  const seen = new Set<string>();
  return drafts.filter((draft) => !seen.has(draft.providerBookId) && seen.add(draft.providerBookId));
}
