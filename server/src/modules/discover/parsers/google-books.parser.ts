import { safeCover, squash } from './goodreads-page-utils';
import { isFrenchIsbn } from './apple-chart.parser';

/** A French new release as the Google Books API describes it. */
export interface GoogleBook {
  isbn13: string;
  title: string;
  author: string;
  coverUrl: string | null;
  publishedDate: string;
  publishedYear: number;
}

interface VolumeInfo {
  title?: unknown;
  authors?: unknown;
  publishedDate?: unknown;
  industryIdentifiers?: { type?: unknown; identifier?: unknown }[];
  imageLinks?: { thumbnail?: unknown };
}

const DAY = 24 * 60 * 60 * 1000;

/** Whether a `volumes` answer read from `startIndex` holds the last results: a page short of `pageSize`, or the end of `totalItems`. */
export function isLastGooglePage(body: string, startIndex: number, pageSize: number): boolean {
  let data: { items?: unknown; totalItems?: unknown } | null;
  try {
    data = JSON.parse(body) as typeof data;
  } catch {
    return true;
  }
  const count = Array.isArray(data?.items) ? data.items.length : 0;
  const total = typeof data?.totalItems === 'number' ? data.totalItems : null;
  return count < pageSize || (total !== null && startIndex + count >= total);
}

/**
 * The books of a `volumes` answer that are French new releases: a French ISBN-13 (978-2, 979-10) and a
 * publication day or month (a bare year is too vague) within `maxAgeDays` of `now`. Anything else gives none.
 */
export function parseGoogleVolumes(body: string, now: number, maxAgeDays: number): GoogleBook[] {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return [];
  }
  const items = (data as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return [];
  return (items as { volumeInfo?: VolumeInfo }[]).flatMap(({ volumeInfo: info }) => {
    const isbn = info?.industryIdentifiers?.find((id) => id.type === 'ISBN_13')?.identifier;
    // A day may come with a time of day ("2026-10-07T00:00:00+02:00"): the day is what counts.
    const date =
      typeof info?.publishedDate === 'string' ? info.publishedDate.replace(/^(\d{4}-\d{2}-\d{2})T[\d:.]+(Z|[+-]\d{2}:?\d{2})?$/, '$1') : '';
    const title = typeof info?.title === 'string' ? squash(info.title) : '';
    if (typeof isbn !== 'string' || !isFrenchIsbn(isbn) || !title || !/^\d{4}-\d{2}(-\d{2})?$/.test(date)) return [];
    const published = Date.parse(date.length === 7 ? `${date}-01` : date);
    if (Number.isNaN(published) || published > now + 31 * DAY || now - published > maxAgeDays * DAY) return [];
    const authors = Array.isArray(info?.authors) ? info.authors.filter((name): name is string => typeof name === 'string') : [];
    const thumbnail = typeof info?.imageLinks?.thumbnail === 'string' ? info.imageLinks.thumbnail.replace(/^http:/, 'https:') : null;
    return [
      {
        isbn13: isbn,
        title,
        author: authors[0] ? squash(authors[0]) : '',
        coverUrl: thumbnail ? safeCover(thumbnail) : null,
        publishedDate: date,
        publishedYear: Number(date.slice(0, 4)),
      },
    ];
  });
}
