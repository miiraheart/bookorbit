import { day } from '../series-catalog/hardcover-series.mapper';
import type { HardcoverAuthorRecord } from '../series-catalog/hardcover-series.client';

/** One of an author's books, as an author follow reads it. */
export interface AuthorWork {
  hardcoverBookId: number;
  slug: string | null;
  title: string;
  releaseDate: string | null;
  audioReleaseDate: string | null;
  isbn13: string | null;
  seriesName: string | null;
  position: number | null;
}

/** Box sets, omnibuses, collections, summaries and the like: never "a new book" by the author. */
const NOISE =
  /\b(box(?:ed)?\s*set|omnibus|collection|anthology|books?\s+\d+\s*[-–]\s*\d+|summary of|study guide|sampler|colou?ring book|calendar|boxset)\b/i;

export function authorWorks(record: HardcoverAuthorRecord): AuthorWork[] {
  const seen = new Set<number>();
  const works: AuthorWork[] = [];
  for (const book of record.books) {
    const title = (book.title ?? '').trim();
    if (!book.id || !title || seen.has(book.id) || NOISE.test(title)) continue;
    seen.add(book.id);
    const series = (book.book_series ?? []).find((entry) => entry.series && entry.series.canonical_id === null);
    const audioDates = (book.audio ?? [])
      .map((edition) => day(edition.release_date))
      .filter((value): value is string => value !== null)
      .sort();
    works.push({
      hardcoverBookId: book.id,
      slug: book.slug?.trim() || null,
      title: title.slice(0, 500),
      releaseDate: day(book.release_date),
      audioReleaseDate: audioDates[0] ?? null,
      isbn13: book.ebook?.find((edition) => edition.isbn_13)?.isbn_13 ?? null,
      seriesName: series?.series?.name ?? null,
      position: typeof series?.position === 'number' ? series.position : null,
    });
  }
  return works;
}

const DAY = 24 * 60 * 60_000;

/**
 * Which works an author follow makes a book watch for. The first time, only the books still to
 * come: the backlist is what she already knows. Later, any book not seen before, dated, and out
 * less than two months ago or still to come. Undated works wait until they get a date.
 */
export function worksToWatch(works: AuthorWork[], fresh: (work: AuthorWork) => boolean, firstSync: boolean, today: string): AuthorWork[] {
  const since = new Date(Date.parse(`${today}T00:00:00Z`) - 60 * DAY).toISOString().slice(0, 10);
  return works.filter((work) => {
    if (!work.releaseDate) return false;
    if (firstSync) return work.releaseDate > today;
    return fresh(work) && work.releaseDate >= since;
  });
}
