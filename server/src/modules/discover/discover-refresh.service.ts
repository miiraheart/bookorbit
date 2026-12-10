import { Injectable, Logger } from '@nestjs/common';
import type { DiscoverRefreshStatus } from '@bookorbit/types';

import {
  DISCOVER_AWARD_REFRESH_MS,
  DISCOVER_AWARD_RETRY_NIGHTS,
  DISCOVER_OPTIONS,
  DISCOVER_POLITENESS,
  JURIED_PRIZES,
  TRENDING_GENRES,
  type JuriedPrize,
} from './discover.config';
import {
  DiscoverChallengeError,
  DiscoverFetcher,
  DiscoverRequestCapError,
  DiscoverThrottledError,
  defaultFetchDeps,
  type DiscoverFetchDeps,
  type DiscoverPoliteness,
} from './discover-fetcher';
import {
  choiceFeedKey,
  choiceIndexKey,
  fetchChoiceFeed,
  fetchChoiceIndex,
  fetchPrizeFeed,
  fetchTrendingFeed,
  prizeFeedKey,
  trendingFeedKey,
  type FeedResult,
} from './discover-feeds';
import { DiscoverRepository } from './discover.repository';

/** Ends the whole pass: the feeds not reached keep yesterday's rows. */
function isStop(err: unknown): err is DiscoverChallengeError | DiscoverRequestCapError | DiscoverThrottledError {
  return err instanceof DiscoverChallengeError || err instanceof DiscoverRequestCapError || err instanceof DiscoverThrottledError;
}

/** Only a full award pass reads the Choice index, so its newest attempt dates the last full pass. */
const CHOICE_INDEX_RE = /^gr:choice:\d{4}$/;

/** Calendar days between two instants, in the server's time zone, so a pass at 16:00 and one at 03:30 count nights alike. */
function nightsBetween(from: number, to: number): number {
  const day = (ms: number) => {
    const date = new Date(ms);
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
  };
  return day(to) - day(from);
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** The Discover feeds, refreshed one polite request at a time. One run at a time; the nightly job and the admin button share it. */
@Injectable()
export class DiscoverRefreshService {
  private readonly logger = new Logger(DiscoverRefreshService.name);
  private state: DiscoverRefreshStatus = {
    running: false,
    startedAt: null,
    finishedAt: null,
    requests: 0,
    feedsOk: 0,
    feedsFailed: 0,
    stopReason: null,
  };
  /** Swapped in tests so nothing really waits or leaves the box. */
  fetchDeps: DiscoverFetchDeps = defaultFetchDeps;
  politeness: DiscoverPoliteness = DISCOVER_POLITENESS;

  constructor(private readonly repo: DiscoverRepository) {}

  status(): DiscoverRefreshStatus {
    return { ...this.state };
  }

  /** Starts a run in the background and answers at once; a run already going is left alone. */
  start(full: boolean): DiscoverRefreshStatus {
    if (!this.state.running) {
      void this.run(full).catch((err: unknown) => this.logger.error(`[discover.refresh] [fail] - ${message(err)}`));
    }
    return this.status();
  }

  /**
   * Trending every time. The full award pass when `full` or once the last one is a week old; on the
   * nights right after it, only the prizes it failed or did not reach.
   */
  async run(full: boolean): Promise<DiscoverRefreshStatus> {
    if (this.state.running) return this.status();
    const deps = this.fetchDeps;
    const fetcher = new DiscoverFetcher(deps, this.politeness);
    this.state = {
      running: true,
      startedAt: new Date(deps.now()).toISOString(),
      finishedAt: null,
      requests: 0,
      feedsOk: 0,
      feedsFailed: 0,
      stopReason: null,
    };
    const startedAt = deps.now();
    try {
      try {
        for (const genre of TRENDING_GENRES)
          await this.feed(fetcher, trendingFeedKey(genre.slug), () => fetchTrendingFeed(fetcher, genre.slug, genre.tab));
        const awards = full ? 'full' : await this.awardPlan(startedAt);
        if (awards === 'full') await this.choice(fetcher, new Date(deps.now()).getFullYear());
        const fromYear = new Date(deps.now()).getFullYear() - DISCOVER_OPTIONS.awardYearsKept + 1;
        for (const prize of awards === 'full' ? JURIED_PRIZES : awards)
          await this.feed(fetcher, prizeFeedKey(prize), () => fetchPrizeFeed(fetcher, prize, fromYear));
      } catch (err) {
        if (!isStop(err)) throw err;
        this.state.stopReason = err.message;
        this.logger.warn(`[discover.refresh] [stop] requests=${fetcher.requests} - ${err.message}`);
      }
      const orphans = await this.repo.deleteOrphanItems();
      this.logger.log(
        `[discover.refresh] [end] durationMs=${deps.now() - startedAt} requests=${fetcher.requests} ok=${this.state.feedsOk} failed=${this.state.feedsFailed} orphans=${orphans}`,
      );
    } finally {
      this.state.requests = fetcher.requests;
      this.state.finishedAt = new Date(deps.now()).toISOString();
      this.state.running = false;
    }
    return this.status();
  }

  /** `full` when the full award pass is due; otherwise the prizes to retry alone tonight, none once the retry nights are over. */
  private async awardPlan(now: number): Promise<'full' | JuriedPrize[]> {
    const feeds = await this.repo.listFeeds();
    const passAt = Math.max(0, ...feeds.filter((feed) => CHOICE_INDEX_RE.test(feed.feedKey)).map((feed) => feed.lastAttemptAt?.getTime() ?? 0));
    if (passAt === 0 || now - passAt > DISCOVER_AWARD_REFRESH_MS) return 'full';
    const nights = nightsBetween(passAt, now);
    if (nights < 1 || nights > DISCOVER_AWARD_RETRY_NIGHTS) return [];
    const byKey = new Map(feeds.map((feed) => [feed.feedKey, feed]));
    return JURIED_PRIZES.filter((prize) => {
      const feed = byKey.get(prizeFeedKey(prize));
      return !feed?.lastAttemptAt || feed.lastError !== null || feed.lastAttemptAt.getTime() < passAt;
    });
  }

  /**
   * The newest Choice years Goodreads has, as many as kept. Once they are known, older years' feeds are dropped.
   * Finding none is noted on this year's index, which also dates the pass.
   */
  private async choice(fetcher: DiscoverFetcher, currentYear: number): Promise<void> {
    const kept: number[] = [];
    for (
      let year = currentYear;
      year > currentYear - DISCOVER_OPTIONS.choiceYearsKept - 1 && kept.length < DISCOVER_OPTIONS.choiceYearsKept;
      year -= 1
    ) {
      let links;
      try {
        links = await fetchChoiceIndex(fetcher, year);
      } catch (err) {
        if (isStop(err)) throw err;
        await this.fail(choiceIndexKey(year), err);
        return;
      }
      if (!links) continue;
      kept.push(year);
      await this.repo.markFeedOk(choiceIndexKey(year), links.length);
      for (const link of links) {
        await this.feed(fetcher, choiceFeedKey(year, link.category), () => fetchChoiceFeed(fetcher, year, link, DISCOVER_OPTIONS.choiceNominees));
      }
    }
    if (kept.length === 0) await this.fail(choiceIndexKey(currentYear), new Error('no Choice Awards index found'));
    if (kept.length < DISCOVER_OPTIONS.choiceYearsKept) return;
    const stale = (await this.repo.listFeeds())
      .map((feed) => feed.feedKey)
      .filter((key) => /^gr:choice:\d{4}/.test(key) && !kept.some((year) => key.startsWith(choiceIndexKey(year))));
    await this.repo.deleteFeeds(stale);
  }

  /** One feed: stored when it parsed enough rows, otherwise yesterday's rows stay and the error is noted. */
  private async feed(fetcher: DiscoverFetcher, feedKey: string, load: () => Promise<FeedResult>): Promise<void> {
    try {
      const result = await load();
      const books = new Set(result.entries.map((entry) => entry.book.goodreadsId)).size;
      if (books < (result.minBooks ?? DISCOVER_POLITENESS.minRowsPerFeed)) {
        await this.fail(feedKey, new Error(`only ${books} books parsed`));
        return;
      }
      await this.repo.replaceFeed(result);
      this.state.feedsOk += 1;
    } catch (err) {
      await this.fail(feedKey, err);
      if (isStop(err)) throw err;
    } finally {
      this.state.requests = fetcher.requests;
    }
  }

  private async fail(feedKey: string, err: unknown): Promise<void> {
    this.state.feedsFailed += 1;
    this.logger.warn(`[discover.refresh] [fail] feed=${feedKey} - ${message(err)}`);
    await this.repo.markFeedFailed(feedKey, message(err));
  }
}
