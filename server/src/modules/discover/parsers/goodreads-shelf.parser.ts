import * as cheerio from 'cheerio';

import {
  bookIdFromHref,
  largeCover,
  parsePublishedYear,
  parseRating,
  squash,
  type ParsedBook,
} from '../../goodreads-http/parsers/goodreads-page-utils';

/** A `/shelf/show/<genre>` page: the genre's most shelved books of all time, in page order. Each book once. */
export function parseShelfPage(html: string): ParsedBook[] {
  const $ = cheerio.load(html);
  const books: ParsedBook[] = [];
  const seen = new Set<string>();
  $('.leftContainer .elementList').each((_, el) => {
    const $el = $(el);
    const titleLink = $el.find('a.bookTitle').first();
    const goodreadsId = bookIdFromHref(titleLink.attr('href'));
    const title = squash(titleLink.text());
    if (!goodreadsId || !title || seen.has(goodreadsId)) return;
    seen.add(goodreadsId);
    const meta = $el.find('.greyText.smallText').first().text();
    books.push({
      goodreadsId,
      title,
      authors: $el
        .find('a.authorName')
        .map((__, author) => squash($(author).text()))
        .get()
        .filter(Boolean),
      coverUrl: largeCover($el.find('a.leftAlignedImage img').first().attr('src')),
      description: null,
      ...parseRating(meta),
      publishedYear: parsePublishedYear(meta),
    });
  });
  return books;
}
