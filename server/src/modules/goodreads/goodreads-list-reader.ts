import { DiscoverChallengeError, hasChallengeMarkers, type DiscoverFetcher } from '../goodreads-http/discover-fetcher';
import { parseListHeader, parseRankedTable } from '../goodreads-http/parsers/goodreads-table.parser';

/** 100 books a page; a list longer than this many pages is read in part and says so. */
export const GOODREADS_LIST_MAX_PAGES = 30;

/** A book of a followed Listopia list, every author kept. */
export interface ListedBook {
  goodreadsId: string;
  title: string;
  authors: string[];
  coverUrl: string | null;
}

export interface ReadList {
  name: string | null;
  books: ListedBook[];
  /** False when the page cap stopped the read before the list's last page. */
  complete: boolean;
}

/**
 * A followed Listopia list, page by page through the shared Goodreads fetcher, until a page has no
 * next page. A page that answers but lists nothing while it carries bot-check markers is a challenge,
 * not an empty list. A list that does not exist is null.
 */
export async function readList(fetcher: DiscoverFetcher, listId: string, maxPages = GOODREADS_LIST_MAX_PAGES): Promise<ReadList | null> {
  if (!/^\d{1,12}$/.test(listId)) throw new Error(`refused list id ${listId}`);
  const books = new Map<string, ListedBook>();
  let name: string | null = null;
  let path: string | null = `/list/show/${listId}`;
  for (let page = 1; path !== null; page += 1) {
    if (page > maxPages) return { name, books: [...books.values()], complete: false };
    const html = await fetcher.page(path);
    if (html === null) {
      if (page === 1) return null;
      break;
    }
    const table = parseRankedTable(html);
    if (table.books.length === 0 && hasChallengeMarkers(html)) throw new DiscoverChallengeError(path);
    if (page === 1) name = parseListHeader(html).title;
    for (const book of table.books) {
      if (!books.has(book.goodreadsId)) {
        books.set(book.goodreadsId, { goodreadsId: book.goodreadsId, title: book.title, authors: book.authors, coverUrl: book.coverUrl });
      }
    }
    path = table.nextPath;
  }
  return { name, books: [...books.values()], complete: true };
}
