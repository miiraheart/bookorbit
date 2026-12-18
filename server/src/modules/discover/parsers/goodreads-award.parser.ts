import * as cheerio from 'cheerio';

import { bookIdFromHref, foldCategory, largeCover, parseRating, squash, type ParsedBook } from '../../goodreads-http/parsers/goodreads-page-utils';

export interface AwardRow extends ParsedBook {
  /** The award line without its year, e.g. "Nebula Award for Best Novel". */
  category: string;
  year: number;
}

export interface AwardPage {
  rows: AwardRow[];
  /** Path of the next award page, null on the last one or when the link points anywhere else. */
  nextPath: string | null;
}

const CATEGORY_RE = /^(.*\S)\s*\((\d{4})\)$/;
const CREDIT_RE = /\((?!Goodreads Author)[^)]+\)/;
const NEXT_PATH_RE = /^\/award\/show\/\d+[\w%-]*\?page=\d+$/;

/** An `/award/show/<id>` page: every award line it lists, in page order. Translators and illustrators are not authors. */
export function parseAwardPage(html: string): AwardPage {
  const $ = cheerio.load(html);
  const rows: AwardRow[] = [];
  $('tr[itemtype="http://schema.org/Book"]').each((_, el) => {
    const row = $(el);
    const goodreadsId = bookIdFromHref(row.find('a.bookTitle').attr('href'));
    const title = squash(row.find('a.bookTitle [itemprop="name"]').first().text());
    const line = CATEGORY_RE.exec(foldCategory(row.find('i').last().text()));
    if (!goodreadsId || !title || !line) return;
    const authors = row
      .find('.authorName__container')
      .filter((__, container) => !CREDIT_RE.test($(container).text()))
      .map((__, container) => squash($(container).find('a.authorName').first().text()))
      .get()
      .filter(Boolean);
    rows.push({
      goodreadsId,
      title,
      authors,
      coverUrl: largeCover(row.find('img.bookCover').attr('src')),
      description: null,
      ...parseRating(row.find('.minirating').text()),
      publishedYear: null,
      category: line[1],
      year: Number(line[2]),
    });
  });
  const next = $('a[rel="next"]').first().attr('href');
  return { rows, nextPath: next && NEXT_PATH_RE.test(next) ? next : null };
}
