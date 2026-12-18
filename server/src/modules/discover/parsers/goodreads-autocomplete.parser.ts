import { safeCover, squash, type ParsedBook } from '../../goodreads-http/parsers/goodreads-page-utils';

/** One hit of Goodreads' book autocomplete, as JSON. */
interface AutocompleteHit {
  bookId?: unknown;
  title?: unknown;
  bookTitleBare?: unknown;
  workId?: unknown;
  author?: { name?: unknown };
  imageUrl?: unknown;
  avgRating?: unknown;
  ratingsCount?: unknown;
}

export interface AutocompleteBook extends ParsedBook {
  /** The title without the series in brackets, for matching. */
  bareTitle: string;
  /** The Goodreads work this edition belongs to. */
  workId: string | null;
}

function num(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

/** The books of a `/book/auto_complete?format=json` answer; anything that is not a list of books gives none. */
export function parseAutocomplete(body: string): AutocompleteBook[] {
  let hits: unknown;
  try {
    hits = JSON.parse(body);
  } catch {
    return [];
  }
  if (!Array.isArray(hits)) return [];
  return (hits as AutocompleteHit[]).flatMap((hit) => {
    const id = typeof hit.bookId === 'string' || typeof hit.bookId === 'number' ? String(hit.bookId) : '';
    const title = typeof hit.title === 'string' ? squash(hit.title) : '';
    const name = typeof hit.author?.name === 'string' ? squash(hit.author.name) : '';
    if (!/^\d+$/.test(id) || !title) return [];
    return [
      {
        goodreadsId: id,
        title,
        bareTitle: typeof hit.bookTitleBare === 'string' ? squash(hit.bookTitleBare) : title,
        workId: typeof hit.workId === 'string' || typeof hit.workId === 'number' ? String(hit.workId) : null,
        authors: name ? [name] : [],
        coverUrl:
          typeof hit.imageUrl === 'string' && !/nophoto/i.test(hit.imageUrl)
            ? safeCover(hit.imageUrl.replace(/\._S[XY]\d+_(?=\.\w+$)/, '._SY475_'))
            : null,
        description: null,
        avgRating: num(hit.avgRating),
        ratingsCount: num(hit.ratingsCount),
        publishedYear: null,
      },
    ];
  });
}
