import * as cheerio from 'cheerio';

import { safeCover, squash } from '../../goodreads-http/parsers/goodreads-page-utils';
import type { RankedBook } from '../../goodreads-http/parsers/goodreads-table.parser';

type ApolloRef = { __ref?: string };
type ApolloState = Record<string, Record<string, unknown>>;

interface TopListEdge {
  rank?: number;
  count?: number;
  node?: ApolloRef;
}

const NEXT_DATA_RE = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/;

function apolloState(html: string): ApolloState | null {
  const json = NEXT_DATA_RE.exec(html)?.[1];
  if (!json) return null;
  try {
    const data = JSON.parse(json) as { props?: { pageProps?: { apolloState?: ApolloState } } };
    return data.props?.pageProps?.apolloState ?? null;
  } catch {
    return null;
  }
}

function deref(state: ApolloState, ref: unknown): Record<string, unknown> | null {
  const key = (ref as ApolloRef | null)?.__ref;
  return key ? (state[key] ?? null) : null;
}

/** Book descriptions come as HTML here; the stored blurb is plain text, like the genre page tooltips. */
function plainText(html: unknown): string | null {
  if (typeof html !== 'string' || !html.trim()) return null;
  const text = squash(
    cheerio
      .load(`<div>${html.replace(/<br\s*\/?>/gi, ' ')}</div>`)('div')
      .first()
      .text(),
  );
  return text || null;
}

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * A `/book/popular_by_date/<year>[/<month>]` page. Its books sit in the page's embedded data, not in
 * the markup: the first batch of the "top list" with each book's work stats and first author. The
 * month page ranks books; the year page ranks works, each pointing at its best edition.
 * `publishedYear` is the page's own year, since that is what the page ranks by.
 */
export function parsePopularByDate(html: string, year: number): RankedBook[] {
  const state = apolloState(html);
  if (!state) return [];
  const root = state.ROOT_QUERY ?? {};
  const listKey = Object.keys(root).find((key) => key.startsWith('getTopList('));
  const edges = ((root[listKey ?? ''] as { edges?: TopListEdge[] } | undefined)?.edges ?? []).filter(Boolean);
  const books: RankedBook[] = [];
  const seen = new Set<string>();
  for (const edge of edges) {
    const node = deref(state, edge.node);
    const work = node?.__typename === 'Work' ? node : deref(state, node?.work);
    const book = node?.__typename === 'Work' ? deref(state, (node.details as { bestBook?: ApolloRef } | undefined)?.bestBook) : node;
    const legacyId = book?.legacyId;
    const goodreadsId = typeof legacyId === 'number' || typeof legacyId === 'string' ? String(legacyId) : null;
    const title = typeof book?.titleComplete === 'string' ? book.titleComplete : typeof book?.title === 'string' ? book.title : '';
    if (!book || !goodreadsId || !/^\d+$/.test(goodreadsId) || !title.trim() || seen.has(goodreadsId)) continue;
    seen.add(goodreadsId);
    const author = deref(state, (book.primaryContributorEdge as { node?: ApolloRef } | undefined)?.node);
    const stats = (work?.stats ?? {}) as { averageRating?: unknown; ratingsCount?: unknown };
    books.push({
      goodreadsId,
      title: squash(title),
      authors: typeof author?.name === 'string' && author.name.trim() ? [squash(author.name)] : [],
      coverUrl: typeof book.imageUrl === 'string' && !/nophoto/i.test(book.imageUrl) ? safeCover(book.imageUrl) : null,
      description: plainText(book.description),
      avgRating: finite(stats.averageRating),
      ratingsCount: finite(stats.ratingsCount),
      publishedYear: year,
      rank: finite(edge.rank) ?? books.length + 1,
      votes: finite(edge.count),
    });
  }
  return books;
}
