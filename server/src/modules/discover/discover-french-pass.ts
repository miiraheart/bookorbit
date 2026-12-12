import { Logger } from '@nestjs/common';
import type { DiscoverSourceKey } from '@bookorbit/types';

import { APPLE_CHARTS, appleFeedKey } from './discover-apple.config';
import { APPLE_TOP_FIRST, appleChartFeed, readAppleChart } from './discover-apple-feeds';
import { WIKI_PRIZES, wikiFeedKey } from './discover-french.config';
import { fetchWikiPrizeFeed } from './discover-french-feeds';
import { isOtherSiteStop, isStop, type DiscoverFetcher } from './discover-fetcher';
import type { FeedResult } from './discover-feeds';
import { GOOGLE_BOOKS_QUERIES, googleBooksFeedKey } from './discover-google-books.config';
import { fetchGoogleBooksFeed } from './discover-google-books-feeds';
import { NOOSFERE_FEED_KEY } from './discover-noosfere.config';
import {
  LIVRADDICT_BOOKCLUB_FEED_KEY,
  LIVRADDICT_EVENTS,
  LIVRADDICT_TOPS,
  livraddictFeedKey,
  livraddictPrizeFeedKey,
  PARIS_FEED_KEY,
  READER_LISTS,
} from './discover-reader-lists.config';
import { fetchLivraddictBookclubFeed, fetchLivraddictFeed, fetchLivraddictPrizeFeed, fetchParisFeed } from './discover-reader-feeds';
import { fetchNoosfereFeed, type SourceCache } from './discover-noosfere-feeds';
import { sourceStop, stopSource } from './discover-source-stops';
import type { IsbnBook, TitleMatcher } from './discover-title-matcher';

type LoadFeed = (feedKey: string, load: () => Promise<FeedResult>, snapshotDate?: string) => Promise<boolean>;

/**
 * The French sources of a run, each on the run's paced session and request cap. A challenge or a throttle
 * from one of their sites stops that source for a day and lets the rest go on; one from Goodreads (the
 * matching lookups) still stops the whole pass.
 */
export class DiscoverFrenchPass {
  private readonly logger = new Logger('DiscoverFrenchPass');

  constructor(
    private readonly fetcher: DiscoverFetcher,
    private readonly matcher: TitleMatcher,
    private readonly cache: SourceCache,
    private readonly feed: LoadFeed,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /**
   * Every night: Apple Books France top charts, the whole store and one per genre, kept as nightly snapshots.
   * All charts are read first, then the books in every chart's top 10 are matched to Goodreads before the rest,
   * so the top 10s get their ratings soonest.
   */
  apple(snapshotDate: string): Promise<void> {
    return this.source('apple-fr', async () => {
      const read = new Map<(typeof APPLE_CHARTS)[number], IsbnBook[] | Error>();
      for (const chart of APPLE_CHARTS) {
        read.set(
          chart,
          await readAppleChart(this.fetcher, chart).catch((err: unknown) => {
            if (isOtherSiteStop(err) || isStop(err)) throw err;
            return err instanceof Error ? err : new Error(String(err));
          }),
        );
      }
      const tops = [...read.values()].flatMap((books) => (books instanceof Error ? [] : books.slice(0, APPLE_TOP_FIRST)));
      await this.matcher.resolveIsbns([...new Map(tops.map((book) => [book.isbn13, book])).values()]);
      for (const chart of APPLE_CHARTS) {
        const books = read.get(chart)!;
        await this.feed(
          appleFeedKey(chart.tab),
          () => (books instanceof Error ? Promise.reject(books) : appleChartFeed(chart, books, this.matcher)),
          snapshotDate,
        );
      }
    });
  }

  /** Twice a week: French prizes Goodreads does not list, from Wikipedia. */
  wikiPrizes(fromYear: number): Promise<void> {
    return this.source('wikipedia-prizes', async () => {
      for (const prize of WIKI_PRIZES) {
        await this.feed(wikiFeedKey(prize), () => fetchWikiPrizeFeed(this.fetcher, prize, fromYear, this.matcher));
      }
    });
  }

  /** Every night, with a key: French new releases per genre from Google Books. */
  googleBooks(key: string, now: number): Promise<void> {
    return this.source('google-books', async () => {
      for (const query of GOOGLE_BOOKS_QUERIES) {
        await this.feed(googleBooksFeedKey(query.tab), () => fetchGoogleBooksFeed(this.fetcher, key, query, this.matcher, now));
      }
    });
  }

  /** In the slow slot: French SF, fantasy and horror releases from nooSFere, this month's page and a few book pages. */
  noosfere(now: Date): Promise<void> {
    return this.source('noosfere', async () => {
      await this.feed(NOOSFERE_FEED_KEY, () => fetchNoosfereFeed(this.fetcher, this.cache, this.matcher, now));
    });
  }

  /** In the slow slot: Livraddict genre tops whose copy is old (a couple a night), the Prix Livraddict page and the book club, each when due. */
  livraddict(lastSuccess: ReadonlyMap<string, Date | null>, now: number): Promise<void> {
    const tops = LIVRADDICT_TOPS.filter(
      (top) => now - (lastSuccess.get(livraddictFeedKey(top.tab))?.getTime() ?? 0) >= READER_LISTS.livraddictMaxAgeMs,
    );
    const year = new Date(now).getFullYear();
    const due = (key: string, maxAgeMs: number) => now - (lastSuccess.get(key)?.getTime() ?? 0) >= maxAgeMs;
    return this.source('livraddict', async () => {
      for (const top of tops.slice(0, READER_LISTS.livraddictPerNight)) {
        await this.feed(livraddictFeedKey(top.tab), () => fetchLivraddictFeed(this.fetcher, top, this.matcher));
      }
      if (due(livraddictPrizeFeedKey(year), LIVRADDICT_EVENTS.prizeMaxAgeMs))
        await this.feed(livraddictPrizeFeedKey(year), () => fetchLivraddictPrizeFeed(this.fetcher, year, this.matcher));
      else if (due(livraddictPrizeFeedKey(year - 1), LIVRADDICT_EVENTS.pastPrizeMaxAgeMs))
        await this.feed(livraddictPrizeFeedKey(year - 1), () => fetchLivraddictPrizeFeed(this.fetcher, year - 1, this.matcher));
      if (due(LIVRADDICT_BOOKCLUB_FEED_KEY, LIVRADDICT_EVENTS.bookclubMaxAgeMs))
        await this.feed(LIVRADDICT_BOOKCLUB_FEED_KEY, () => fetchLivraddictBookclubFeed(this.fetcher, this.matcher));
    });
  }

  /** Weekly (or on a full pass): the Paris libraries' most reserved books. */
  async paris(lastSuccess: ReadonlyMap<string, Date | null>, now: number, full: boolean): Promise<void> {
    if (!full && now - (lastSuccess.get(PARIS_FEED_KEY)?.getTime() ?? 0) < READER_LISTS.parisMaxAgeMs) return;
    await this.source('paris', async () => {
      await this.feed(PARIS_FEED_KEY, () => fetchParisFeed(this.fetcher, this.matcher));
    });
  }

  /**
   * One source's part of the run. A source stopped by a challenge or throttle within the last day is skipped;
   * a new one stops it for a day (the sources page shows it) and the run goes on with the others.
   */
  private async source(name: DiscoverSourceKey, run: () => Promise<void>): Promise<void> {
    const now = this.now();
    const stop = await sourceStop(this.cache, name, now);
    if (stop) {
      this.logger.log(`[discover.refresh] [source-skip] source=${name} until=${stop.until} - ${stop.reason}`);
      return;
    }
    try {
      await run();
    } catch (err) {
      if (!isOtherSiteStop(err)) throw err;
      await stopSource(this.cache, name, now, err.message);
      this.logger.warn(`[discover.refresh] [source-stop] source=${name} requests=${this.fetcher.requests} - ${err.message}`);
    }
  }
}
