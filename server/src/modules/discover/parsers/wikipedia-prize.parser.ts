import * as cheerio from 'cheerio';
import type { DiscoverGenreTab } from '@bookorbit/types';

import type { WikiPrize, WikiPrizeSection } from '../discover-french.config';
import { squash } from '../../goodreads-http/parsers/goodreads-page-utils';

/** One winner as a French Wikipedia prize page lists it: no Goodreads id, only title and author. */
export interface WikiWinner {
  year: number;
  title: string;
  author: string;
  tabs: readonly DiscoverGenreTab[];
  label: string | null;
}

const NOTE_RE = /\[[^\]]*\]/g;
const EDIT_RE = /\s*\[?modifier( \| modifier le code)?\]?\s*$/i;
const TRAILING_PAREN_RE = /\s*\([^()]*\)\s*$/;
const YEAR_AUTHOR_TITLE_RE = /^(\d{4})\s*:\s*([^,]+?),\s*(.+)$/;
const YEAR_TITLE_BY_AUTHOR_RE = /^(\d{4})\s*:\s*(.+?)\s+par\s+(.+)$/;
const CATEGORY_LINE_RE = /^([^:]+?)\s*:\s*(.+)$/;
/** "Title de Author (Publisher)": the first " de " followed by a capitalised name. */
const TITLE_DE_AUTHOR_RE = /^(.+?)\s+de\s+(\p{Lu}[^,(]+?)\s*(?:[,(].*)?$/u;

function clean(text: string): string {
  return squash(text.replace(NOTE_RE, ' ')).replace(/\s+([,;.])/g, '$1');
}

/** "Hervé Le Corre, Traverser la nuit (Rivages)" keeps the title; a translator note or a publisher in brackets goes. */
function title(text: string): string {
  let out = text.replace(/\s*\(trad\.[^)]*\)\s*$/i, '');
  while (TRAILING_PAREN_RE.test(out) && out.replace(TRAILING_PAREN_RE, '').trim()) out = out.replace(TRAILING_PAREN_RE, '');
  return out.replace(/^[«"]\s*|\s*[»"]$/g, '').trim();
}

/** The first named author: "Morgane Caussarieu et Vincent Tassy" stays whole, a publisher after a comma goes. */
function author(text: string): string {
  return text
    .split(',')[0]
    .replace(/\s*\(trad\.[^)]*\)/i, '')
    .trim();
}

function readLine(prize: WikiPrize, section: WikiPrizeSection, heading: string, line: string): WikiWinner | null {
  if (prize.format === 'category-title-author') {
    const year = Number(section.heading.exec(heading)?.[1]);
    const match = CATEGORY_LINE_RE.exec(line);
    if (!match || !Number.isInteger(year) || !section.category?.test(match[1].trim())) return null;
    const rest = match[2].trim();
    const [titleText, authorText] = rest.includes(';')
      ? [rest.slice(0, rest.indexOf(';')), rest.slice(rest.indexOf(';') + 1)]
      : (TITLE_DE_AUTHOR_RE.exec(rest)?.slice(1, 3) ?? [rest.split(',')[0], rest.split(',').slice(1).join(',')]);
    return { year, title: title(titleText), author: author(authorText), tabs: section.tabs, label: match[1].trim() };
  }
  const match = (prize.format === 'year-author-title' ? YEAR_AUTHOR_TITLE_RE : YEAR_TITLE_BY_AUTHOR_RE).exec(line);
  if (!match) return null;
  const [titleText, authorText] = prize.format === 'year-author-title' ? [match[3], match[2]] : [match[2], match[3]];
  return { year: Number(match[1]), title: title(titleText), author: author(authorText), tabs: section.tabs, label: section.label };
}

/**
 * The winners of a prize from its French Wikipedia page, in page order. Only lines under the prize's
 * own headings count; nominees listed under a winner (nested lists) and footnote marks are left out.
 */
export function parseWikiPrize(html: string, prize: WikiPrize): WikiWinner[] {
  const $ = cheerio.load(html);
  const root = $('#mw-content-text').length ? $('#mw-content-text') : $('body');
  const winners: WikiWinner[] = [];
  let heading = '';
  root.find('h2, h3, h4, li, p').each((_, el) => {
    const $el = $(el);
    if (/^h[2-4]$/i.test(el.tagName)) {
      heading = clean($el.text()).replace(EDIT_RE, '').trim();
      return;
    }
    const section = prize.sections.find((entry) => entry.heading.test(heading));
    if (!section) return;
    const own = $el.clone();
    own.find('ul, ol, sup.reference').remove();
    const winner = readLine(prize, section, heading, clean(own.text()));
    if (winner && winner.title && winner.author) winners.push(winner);
  });
  return winners;
}
