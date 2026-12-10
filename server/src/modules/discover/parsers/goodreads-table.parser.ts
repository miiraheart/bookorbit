import * as cheerio from 'cheerio';

import { bookIdFromHref, largeCover, parseCount, parsePublishedYear, parseRating, parseVotes, squash, type ParsedBook } from './goodreads-page-utils';

/** A book in a numbered Goodreads table, with its place and its votes (lists) or readers (charts). */
export interface RankedBook extends ParsedBook {
  rank: number;
  votes: number | null;
}

export interface RankedTable {
  books: RankedBook[];
  /** The next page of a list, only when it is that same list on goodreads.com. */
  nextPath: string | null;
}

export interface ListHeader {
  title: string | null;
  bookCount: number | null;
  voters: number | null;
}

const LIST_NEXT_RE = /^\/list\/show\/\d+[\w.%-]*\?page=\d+$/;
const TITLE_COUNT_RE = /^(.*?)\s*\(([\d,]+) books?\)\s*$/;
const VOTERS_RE = /based on ([\d,]+) votes/;

/**
 * A `/book/most_read` chart or a `/list/show/<id>` page: one numbered row per book, most read or most
 * voted first. Each book once; rows without a book link or a place are skipped.
 */
export function parseRankedTable(html: string): RankedTable {
  const $ = cheerio.load(html);
  const books: RankedBook[] = [];
  const seen = new Set<string>();
  $('table.tableList tr').each((_, row) => {
    const $row = $(row);
    const titleLink = $row.find('a.bookTitle').first();
    const goodreadsId = bookIdFromHref(titleLink.attr('href'));
    const rank = Number(squash($row.find('td.number').first().text()));
    const title = squash(titleLink.find('[itemprop="name"]').first().text() || titleLink.text());
    if (!goodreadsId || !title || !Number.isInteger(rank) || rank < 1 || seen.has(goodreadsId)) return;
    seen.add(goodreadsId);
    const meta = $row.find('.greyText.smallText').first().text();
    books.push({
      goodreadsId,
      title,
      authors: $row
        .find('a.authorName')
        .map((__, el) => squash($(el).text()))
        .get()
        .filter(Boolean),
      coverUrl: largeCover($row.find('img.bookCover').first().attr('src')),
      description: null,
      ...parseRating($row.find('.minirating').first().text() || meta),
      publishedYear: parsePublishedYear(meta),
      rank,
      votes: parseVotes($row.text()),
    });
  });
  const next = $('a.next_page[rel="next"]').first().attr('href') ?? null;
  return { books, nextPath: next && LIST_NEXT_RE.test(next) ? next : null };
}

/** A list's name and size from its page head: "Best Books Ever (80467 books)" and "... based on 300085 votes". */
export function parseListHeader(html: string): ListHeader {
  const $ = cheerio.load(html);
  const match = TITLE_COUNT_RE.exec(squash($('title').first().text()));
  const description = $('meta[name="description"]').attr('content') ?? '';
  return {
    title: match ? match[1] || null : null,
    bookCount: match ? parseCount(match[2]) : null,
    voters: parseCount(VOTERS_RE.exec(description)?.[1]),
  };
}
