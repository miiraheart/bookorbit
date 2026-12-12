import type { DiscoverGenreTab } from '@bookorbit/types';

import {
  GOOGLE_BOOKS_LIMITS,
  GOOGLE_BOOKS_PUBLISHERS,
  googleBooksCacheKey,
  googleBooksFeedKey,
  googleBooksOrigin,
  googleBooksPath,
  googleBooksSoonKey,
  type GoogleBooksPublisher,
} from './discover-google-books.config';
import { isStop, type DiscoverFetcher } from './discover-fetcher';
import type { FeedResult } from './discover-feeds';
import type { SourceCache } from './discover-noosfere-feeds';
import { keptReleases, releaseFeed, splitReleases, stalestKeys, type CachedReleases } from './discover-releases';
import type { TitleMatcher } from './discover-title-matcher';
import { parseGoogleVolumes } from './parsers/google-books.parser';

/** One publisher's newest French books, newest first as the API orders them. */
export async function readGooglePublisher(fetcher: DiscoverFetcher, key: string, query: GoogleBooksPublisher) {
  const body = await fetcher.page(googleBooksPath(query.publisher), googleBooksOrigin(key));
  if (body === null) throw new Error(`no Google Books answer for ${query.publisher}`);
  return parseGoogleVolumes(body, query.publisher, query.tab === 'young-adult');
}

/**
 * Reads the publishers whose copy is oldest (a few a night) and keeps each answer. A failed one keeps its old
 * copy and is returned; a challenge or throttle stops them all.
 */
export async function refreshGooglePublishers(fetcher: DiscoverFetcher, cache: SourceCache, key: string, now: Date): Promise<string[]> {
  const failed: string[] = [];
  const keys = await stalestKeys(
    cache,
    GOOGLE_BOOKS_PUBLISHERS.map(googleBooksCacheKey),
    GOOGLE_BOOKS_LIMITS.queriesPerNight,
    now.getTime(),
    GOOGLE_BOOKS_LIMITS.freshDays,
  );
  for (const query of GOOGLE_BOOKS_PUBLISHERS.filter((entry) => keys.includes(googleBooksCacheKey(entry)))) {
    try {
      const books = await readGooglePublisher(fetcher, key, query);
      const kept: CachedReleases = { fetchedAt: now.toISOString(), books: books.map((book) => ({ ...book, tab: query.tab })) };
      await cache.saveSource(googleBooksCacheKey(query), kept, now);
    } catch (err) {
      if (isStop(err)) throw err;
      failed.push(`${query.publisher}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return failed;
}

/**
 * A genre's French releases from the kept publisher searches: out in the last 120 days, newest first, and
 * announced, soonest first. A tab with no publisher gets empty shelves, so older rows leave.
 */
export async function googleBooksFeeds(
  cache: SourceCache,
  matcher: TitleMatcher,
  tab: DiscoverGenreTab,
  now: Date,
): Promise<{ recent: FeedResult; soon: FeedResult }> {
  const books = await keptReleases(cache, GOOGLE_BOOKS_PUBLISHERS.filter((query) => query.tab === tab).map(googleBooksCacheKey));
  const { recent, soon } = splitReleases(books, now.getTime(), GOOGLE_BOOKS_LIMITS.maxAgeDays, GOOGLE_BOOKS_LIMITS.maxAheadDays);
  return {
    recent: await releaseFeed(googleBooksFeedKey(tab), 'new', recent, matcher),
    soon: await releaseFeed(googleBooksSoonKey(tab), 'soon', soon, matcher),
  };
}
