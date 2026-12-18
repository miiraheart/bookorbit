import * as cheerio from 'cheerio';

import { largeCover, parseCount, squash } from '../../goodreads-http/parsers/goodreads-page-utils';

/** One public list as a genre's list catalogue shows it. */
export interface ParsedListCard {
  id: string;
  /** The list's own page on goodreads.com, e.g. `/list/show/50.The_Best_Epic_Fantasy_fiction_`. */
  path: string;
  title: string;
  bookCount: number | null;
  voters: number | null;
  covers: string[];
}

const LIST_PATH_RE = /^\/list\/show\/(\d+)(?:\.[\w%-]*)?$/;
const DETAILS_RE = /([\d,]+)\s+books?\s*[-—–]\s*([\d,]+)\s+voters?/;

/** A `/list/tag/<genre>` page: its lists in page order, each once. Links that are not a plain list page are skipped. */
export function parseListTag(html: string, maxCovers = 4): ParsedListCard[] {
  const $ = cheerio.load(html);
  const lists: ParsedListCard[] = [];
  const seen = new Set<string>();
  $('.listRowsFull .cell').each((_, cell) => {
    const $cell = $(cell);
    const link = $cell.find('a.listTitle').first();
    const path = link.attr('href') ?? '';
    const id = LIST_PATH_RE.exec(path)?.[1];
    const title = squash(link.text());
    if (!id || !title || seen.has(id)) return;
    seen.add(id);
    const details = DETAILS_RE.exec(squash($cell.find('.listFullDetails').first().text()));
    lists.push({
      id,
      path,
      title,
      bookCount: parseCount(details?.[1]),
      voters: parseCount(details?.[2]),
      covers: $cell
        .find('.listImgs img')
        .map((__, img) => largeCover($(img).attr('src')))
        .get()
        .filter((src): src is string => typeof src === 'string')
        .slice(0, maxCovers),
    });
  });
  return lists;
}
