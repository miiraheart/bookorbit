import type { DiscoverGenreTab } from '@bookorbit/types';

import {
  BNF_FEED_KEYS,
  BNF_HOME_PATH,
  BNF_LIMITS,
  BNF_ORIGIN,
  BNF_PUBLISHERS,
  bnfCacheKey,
  bnfPagePath,
  bnfSearchPath,
  type BnfPublisher,
} from './discover-bnf.config';
import type { DiscoverFetcher } from './discover-fetcher';
import type { FeedResult } from './discover-feeds';
import type { SourceCache } from './discover-noosfere-feeds';
import { keptReleases, releaseFeed, releaseTime, splitReleases, stalestKeys, type CachedReleases } from './discover-releases';
import type { TitleMatcher } from './discover-title-matcher';
import { parseBnfResults, parseBnfSessionId, type BnfRelease } from './parsers/bnf.parser';

const DAY = 24 * 60 * 60 * 1000;

async function required(fetcher: DiscoverFetcher, path: string): Promise<string> {
  const html = await fetcher.page(path, BNF_ORIGIN);
  if (html === null) throw new Error(`no BnF page ${path.replace(/;jsessionid=\w+/, '')}`);
  return html;
}

/** The tab an announcement joins, or null for children's books, reissues and collections the publisher entry leaves out. */
export function bnfTab(publisher: BnfPublisher, book: BnfRelease): DiscoverGenreTab | null {
  const collection = (book.collection ?? '').toLowerCase();
  if (book.youth || book.reissue || publisher.skip?.includes(collection)) return null;
  if (!publisher.collections) return publisher.tab;
  return publisher.collections[collection] ?? null;
}

/**
 * One publisher's announcements, latest planned day first: a fresh session, its filtered first page, and the
 * next page while the list has not yet gone back past the new-release window.
 */
export async function readBnfPublisher(fetcher: DiscoverFetcher, publisher: BnfPublisher, now: number): Promise<BnfRelease[]> {
  const session = parseBnfSessionId(await required(fetcher, BNF_HOME_PATH));
  if (!session) throw new Error('no BnF session id on the home page');
  const first = parseBnfResults(await required(fetcher, bnfSearchPath(session, publisher)));
  if (!first) throw new Error(`no BnF results page for ${publisher.name}`);
  const books = [...first.books];
  const windowStart = now - BNF_LIMITS.maxAgeDays * DAY;
  for (let page = 2; page <= BNF_LIMITS.pagesPerPublisher && books.length > 0 && books.length < first.total; page += 1) {
    if (Math.min(...books.map((book) => releaseTime(book.publishedDate))) < windowStart) break;
    const next = parseBnfResults(await required(fetcher, bnfPagePath(session, page)));
    if (!next) throw new Error(`no BnF results page ${page} for ${publisher.name}`);
    if (next.books.length === 0) break;
    books.push(...next.books);
  }
  return books;
}

/** Reads the stalest publishers (a few a run) and keeps what each gave. */
export async function refreshBnfPublishers(fetcher: DiscoverFetcher, cache: SourceCache, now: Date): Promise<void> {
  const keys = await stalestKeys(cache, BNF_PUBLISHERS.map(bnfCacheKey), BNF_LIMITS.publishersPerRun, now.getTime(), BNF_LIMITS.freshDays);
  for (const publisher of BNF_PUBLISHERS.filter((entry) => keys.includes(bnfCacheKey(entry)))) {
    const books = await readBnfPublisher(fetcher, publisher, now.getTime());
    const kept: CachedReleases = {
      fetchedAt: now.toISOString(),
      books: books.flatMap((book) => {
        const tab = bnfTab(publisher, book);
        return tab
          ? [
              {
                isbn13: book.isbn13,
                title: book.title,
                author: book.author,
                publisher: book.publisher,
                coverUrl: book.coverUrl,
                publishedDate: book.publishedDate,
                tab,
              },
            ]
          : [];
      }),
    };
    await cache.saveSource(bnfCacheKey(publisher), kept, now);
  }
}

/** The kept announcements as two shelves: out in the last 60 days, newest first, and coming soon, soonest first. */
export async function bnfFeeds(cache: SourceCache, matcher: TitleMatcher, now: Date): Promise<{ recent: FeedResult; soon: FeedResult }> {
  const books = await keptReleases(cache, BNF_PUBLISHERS.map(bnfCacheKey));
  const { recent, soon } = splitReleases(books, now.getTime(), BNF_LIMITS.maxAgeDays, BNF_LIMITS.maxAheadDays);
  return {
    recent: await releaseFeed(BNF_FEED_KEYS.recent, 'new', recent, matcher),
    soon: await releaseFeed(BNF_FEED_KEYS.soon, 'soon', soon, matcher),
  };
}
