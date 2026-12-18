import * as cheerio from 'cheerio';

import {
  bookIdFromHref,
  largeCover,
  parsePublishedYear,
  parseRating,
  squash,
  unescapeJsString,
  type ParsedBook,
} from '../../goodreads-http/parsers/goodreads-page-utils';

const TOOLTIP_RE = /new Tip\(\$\('(bookCover\d+_\d+)'\),\s*"((?:[^"\\]|\\.)*)"/g;
const WRAPPER_ID_RE = /^bookCover\d+_(\d+)$/;

/** The tooltip markup per cover id: author, rating, year and blurb live only there. */
function tooltips(html: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const match of html.matchAll(TOOLTIP_RE)) found.set(match[1], unescapeJsString(match[2]));
  return found;
}

function fromTooltip(markup: string | undefined): Omit<ParsedBook, 'goodreadsId' | 'title' | 'coverUrl'> {
  if (!markup) return { authors: [], description: null, avgRating: null, ratingsCount: null, publishedYear: null };
  const $ = cheerio.load(markup);
  const meta = $('.smallText').first().text();
  const full = $('span[id^="freeText"]').not('[id^="freeTextContainer"]').first().text().trim();
  const preview = $('span[id^="freeTextContainer"]').first().text().trim();
  return {
    authors: $('a.authorName')
      .map((_, el) => squash($(el).text()))
      .get()
      .filter(Boolean),
    description: full || preview || null,
    ...parseRating(meta),
    publishedYear: parsePublishedYear(meta),
  };
}

/** A `/genres/most_read/<slug>` page, most read first. Each book once. */
export function parseGenreMostRead(html: string): ParsedBook[] {
  const $ = cheerio.load(html);
  const tips = tooltips(html);
  const books: ParsedBook[] = [];
  const seen = new Set<string>();
  $('div.coverWrapper[id^="bookCover"]').each((_, el) => {
    const wrapperId = $(el).attr('id') ?? '';
    const link = $(el).find('a[href*="/book/show/"]').first();
    const goodreadsId = WRAPPER_ID_RE.exec(wrapperId)?.[1] ?? bookIdFromHref(link.attr('href'));
    const img = $(el).find('img').first();
    const title = squash(img.attr('alt') ?? '');
    if (!goodreadsId || !title || seen.has(goodreadsId)) return;
    seen.add(goodreadsId);
    books.push({ goodreadsId, title, coverUrl: largeCover(img.attr('src')), ...fromTooltip(tips.get(wrapperId)) });
  });
  return books;
}
