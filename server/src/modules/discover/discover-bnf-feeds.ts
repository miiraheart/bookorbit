import type { DiscoverGenreTab } from '@bookorbit/types';

import {
  BNF_FEED_KEYS,
  BNF_HOME_PATH,
  BNF_LIMITS,
  BNF_ORIGIN,
  BNF_PARUTION,
  BNF_PUBLISHERS,
  bnfCacheKey,
  bnfFilterPath,
  bnfPagePath,
  bnfSearchPath,
  bnfSortPath,
  type BnfPublisher,
} from './discover-bnf.config';
import { isStop, type DiscoverFetcher } from './discover-fetcher';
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

/** The tab an announcement joins, or null for children's books, reissues and collections the publisher leaves out. */
export function bnfTab(publisher: BnfPublisher, book: BnfRelease): DiscoverGenreTab | null {
  if (book.youth || book.reissue) return null;
  const collection = (book.collection ?? '').toLowerCase();
  const listed = publisher.collections?.[collection];
  return listed === undefined ? publisher.tab : listed;
}

/** The home page opens a session; every publisher of the run is searched inside it. */
export async function openBnfSession(fetcher: DiscoverFetcher): Promise<string> {
  const session = parseBnfSessionId(await required(fetcher, BNF_HOME_PATH));
  if (!session) throw new Error('no BnF session id on the home page');
  return session;
}

/**
 * One publisher's announcements, latest planned day first: its filtered first page (a new filter replaces the
 * last one in the session), and the next page while the list has not yet gone back past the new-release window.
 */
export async function readBnfPublisher(fetcher: DiscoverFetcher, session: string, publisher: BnfPublisher, now: number): Promise<BnfRelease[]> {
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

/** The first page of one publisher under the filters already set in the session. */
export async function readBnfComing(fetcher: DiscoverFetcher, session: string, publisher: BnfPublisher): Promise<BnfRelease[]> {
  const page = parseBnfResults(await required(fetcher, bnfSearchPath(session, publisher)));
  if (!page) throw new Error(`no BnF results page for ${publisher.name}`);
  return page.books;
}

async function setFilter(fetcher: DiscoverFetcher, path: string): Promise<void> {
  if (!parseBnfResults(await required(fetcher, path))) throw new Error('no BnF results page after a filter');
}

/**
 * Reads the stalest publishers (a few a run, one session for all) and keeps what each gave: under "Paru", latest
 * day first, what came out recently; under "A paraitre" sorted soonest first, what comes next, so a house with many
 * far announcements still shows both. Nothing is sent when all are fresh.
 */
export async function refreshBnfPublishers(fetcher: DiscoverFetcher, cache: SourceCache, now: Date): Promise<void> {
  const keys = await stalestKeys(cache, BNF_PUBLISHERS.map(bnfCacheKey), BNF_LIMITS.publishersPerRun, now.getTime(), BNF_LIMITS.freshDays);
  const due = BNF_PUBLISHERS.filter((entry) => keys.includes(bnfCacheKey(entry)));
  if (due.length === 0) return;
  const session = await openBnfSession(fetcher);
  await setFilter(fetcher, bnfFilterPath(session, 'PARUTION', BNF_PARUTION.out));
  const read = new Map<BnfPublisher, BnfRelease[]>();
  const failed = new Set<BnfPublisher>();
  // One publisher whose page fails keeps what it gave before and waits its turn again, so it never holds the others back.
  const attempt = async (publisher: BnfPublisher, work: () => Promise<BnfRelease[]>): Promise<BnfRelease[]> => {
    try {
      return await work();
    } catch (err) {
      if (isStop(err)) throw err;
      failed.add(publisher);
      return [];
    }
  };
  for (const publisher of due) read.set(publisher, await attempt(publisher, () => readBnfPublisher(fetcher, session, publisher, now.getTime())));
  await setFilter(fetcher, bnfFilterPath(session, 'PARUTION', BNF_PARUTION.coming));
  await setFilter(fetcher, bnfSortPath(session, 0));
  for (const publisher of due) {
    if (failed.has(publisher)) continue;
    read.get(publisher)!.push(...(await attempt(publisher, () => readBnfComing(fetcher, session, publisher))));
  }
  const before = await cache.sources([...failed].map(bnfCacheKey));
  for (const [publisher, books] of read) {
    const kept: CachedReleases = {
      fetchedAt: now.toISOString(),
      books: failed.has(publisher)
        ? ((before.get(bnfCacheKey(publisher)) as Partial<CachedReleases> | undefined)?.books ?? [])
        : books.flatMap((book) => {
            const tab = bnfTab(publisher, book);
            const { isbn13, title, author, publisher: name, coverUrl, publishedDate } = book;
            return tab ? [{ isbn13, title, author, publisher: name, coverUrl, publishedDate, tab }] : [];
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
