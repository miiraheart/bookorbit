import * as cheerio from 'cheerio';
import type { DiscoverAwardRole } from '@bookorbit/types';

import { bookIdFromHref, largeCover, squash, type ParsedBook } from '../../goodreads-http/parsers/goodreads-page-utils';

export interface ChoiceCategoryLink {
  /** The category part of the slug, e.g. `fantasy`, `ya-fiction`, `debut-novel`. */
  category: string;
  slug: string;
  label: string;
}

export interface ChoiceNominee extends ParsedBook {
  role: DiscoverAwardRole;
}

const CATEGORY_SLUG_RE = /^(?:readers-favorite|best)-(.+?)(?:-books)?-(\d{4})$/;

/**
 * The categories of one Choice Awards year, read from its index page: the slugs changed between
 * years (`best-fiction-books-2025` became `readers-favorite-fiction-books-2025`), so they are never built.
 */
export function parseChoiceIndex(html: string, year: number): ChoiceCategoryLink[] {
  const $ = cheerio.load(html);
  const links: ChoiceCategoryLink[] = [];
  $('div.category a[href^="/choiceawards/"]').each((_, el) => {
    const slug = ($(el).attr('href') ?? '').replace('/choiceawards/', '').split(/[?#]/)[0];
    const match = CATEGORY_SLUG_RE.exec(slug);
    if (!match || Number(match[2]) !== year || links.some((link) => link.slug === slug)) return;
    links.push({ category: match[1], slug, label: squash($(el).text()) });
  });
  return links;
}

/** "The Midnight Train by Matt Haig": the last " by " splits, since a title may hold one too. */
function splitAlt(alt: string): { title: string; authors: string[] } {
  const cut = alt.lastIndexOf(' by ');
  if (cut <= 0) return { title: squash(alt), authors: [] };
  return { title: squash(alt.slice(0, cut)), authors: [squash(alt.slice(cut + 4))].filter(Boolean) };
}

/** One Choice category page, most votes first. The winner is also listed among the nominees. */
export function parseChoiceCategory(html: string): ChoiceNominee[] {
  const $ = cheerio.load(html);
  const winnerId = bookIdFromHref($('a.winningTitle').first().attr('href'));
  const winnerBlurb = squash($('.gcaBookDescription').first().text()) || null;
  const nominees: ChoiceNominee[] = [];
  $('a.pollAnswer__bookLink').each((_, el) => {
    const goodreadsId = bookIdFromHref($(el).attr('href'));
    const img = $(el).find('img').first();
    const { title, authors } = splitAlt(img.attr('alt') ?? '');
    if (!goodreadsId || !title || nominees.some((book) => book.goodreadsId === goodreadsId)) return;
    const winner = goodreadsId === winnerId;
    nominees.push({
      goodreadsId,
      title,
      authors,
      coverUrl: largeCover(img.attr('src')),
      description: winner ? winnerBlurb : null,
      avgRating: null,
      ratingsCount: null,
      publishedYear: null,
      role: winner ? 'winner' : 'nominee',
    });
  });
  return nominees;
}
