import { Logger } from '@nestjs/common';

import { APPLE_CHARTS, appleFeedKey } from './discover-apple.config';
import { fetchAppleChartFeed } from './discover-apple-feeds';
import { WIKI_PRIZES, wikiFeedKey } from './discover-french.config';
import { fetchWikiPrizeFeed } from './discover-french-feeds';
import { isOtherSiteStop, type DiscoverFetcher } from './discover-fetcher';
import type { FeedResult } from './discover-feeds';
import { NOOSFERE_FEED_KEY } from './discover-noosfere.config';
import { fetchNoosfereFeed, type SourceCache } from './discover-noosfere-feeds';
import type { TitleMatcher } from './discover-title-matcher';

type LoadFeed = (feedKey: string, load: () => Promise<FeedResult>, snapshotDate?: string) => Promise<boolean>;

/**
 * The French sources of a run, each on the run's paced session and request cap. A challenge or a throttle
 * from one of their sites stops that source for the night and lets the rest go on; one from Goodreads (the
 * matching lookups) still stops the whole pass.
 */
export class DiscoverFrenchPass {
  private readonly logger = new Logger('DiscoverFrenchPass');

  constructor(
    private readonly fetcher: DiscoverFetcher,
    private readonly matcher: TitleMatcher,
    private readonly cache: SourceCache,
    private readonly feed: LoadFeed,
  ) {}

  /** Every night: Apple Books France top charts, the whole store and one per genre, kept as nightly snapshots. */
  apple(snapshotDate: string): Promise<void> {
    return this.source('apple', async () => {
      for (const chart of APPLE_CHARTS) {
        await this.feed(appleFeedKey(chart.tab), () => fetchAppleChartFeed(this.fetcher, chart, this.matcher), snapshotDate);
      }
    });
  }

  /** Twice a week: French prizes Goodreads does not list, from Wikipedia. */
  wikiPrizes(fromYear: number): Promise<void> {
    return this.source('wikipedia', async () => {
      for (const prize of WIKI_PRIZES) {
        await this.feed(wikiFeedKey(prize), () => fetchWikiPrizeFeed(this.fetcher, prize, fromYear, this.matcher));
      }
    });
  }

  /** Twice a week: French SF, fantasy and horror releases from nooSFere. */
  noosfere(now: Date): Promise<void> {
    return this.source('noosfere', async () => {
      await this.feed(NOOSFERE_FEED_KEY, () => fetchNoosfereFeed(this.fetcher, this.cache, this.matcher, now));
    });
  }

  private async source(name: string, run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (err) {
      if (!isOtherSiteStop(err)) throw err;
      this.logger.warn(`[discover.refresh] [source-stop] source=${name} requests=${this.fetcher.requests} - ${err.message}`);
    }
  }
}
