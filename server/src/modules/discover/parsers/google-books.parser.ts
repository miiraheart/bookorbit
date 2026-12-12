import { isIsbn13, releaseDate, type DatedRelease } from '../discover-releases';
import { safeCover, squash } from './goodreads-page-utils';

interface VolumeInfo {
  title?: unknown;
  authors?: unknown;
  publisher?: unknown;
  publishedDate?: unknown;
  language?: unknown;
  categories?: unknown;
  industryIdentifiers?: { type?: unknown; identifier?: unknown }[];
  imageLinks?: { thumbnail?: unknown };
}

const YOUTH_RE = /juvenile|young adult/i;

/**
 * The French books of a `volumes` answer, whatever their date: language `fr`, an ISBN-13 and a release day
 * or month. Children's and teen categories are left out unless `youth` asks for them. Anything else gives none.
 */
export function parseGoogleVolumes(body: string, publisher: string, youth = false): DatedRelease[] {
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
    const publishedDate = releaseDate(info?.publishedDate);
    const title = typeof info?.title === 'string' ? squash(info.title) : '';
    const categories = Array.isArray(info?.categories) ? info.categories.filter((name): name is string => typeof name === 'string') : [];
    if (info?.language !== 'fr' || !isIsbn13(isbn) || !publishedDate || !title) return [];
    if (!youth && categories.some((name) => YOUTH_RE.test(name))) return [];
    const authors = Array.isArray(info.authors) ? info.authors.filter((name): name is string => typeof name === 'string') : [];
    const thumbnail = typeof info.imageLinks?.thumbnail === 'string' ? info.imageLinks.thumbnail.replace(/^http:/, 'https:') : null;
    return [
      {
        isbn13: isbn,
        title,
        author: authors[0] ? squash(authors[0]) : '',
        publisher: typeof info.publisher === 'string' && info.publisher.trim() ? squash(info.publisher) : publisher,
        coverUrl: thumbnail ? safeCover(thumbnail) : null,
        publishedDate,
      },
    ];
  });
}
