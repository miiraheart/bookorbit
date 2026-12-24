import { Injectable, Logger } from '@nestjs/common';
import type { DiscoverRefreshStatus } from '@bookorbit/types';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { DiscoverRefreshRunKind } from '../../db/schema';

import { DISCOVER_OPTIONS, DISCOVER_POLITENESS, TRENDING_GENRES } from './discover.config';
import { ALL_PRIZES } from './discover-french.config';
import { readChoiceAwards } from './discover-choice-pass';
import { DiscoverFrenchPass } from './discover-french-pass';
import { googleBooksFeedKey } from './discover-google-books.config';
import { NOOSFERE_FEED_KEY, SLOW_SOURCES } from './discover-noosfere.config';
import { livraddictFeedKey } from './discover-reader-lists.config';
import { DiscoverHoldingsRepository } from './discover-holdings.repository';
import { ALL_SOURCES_ON, sourceRules, type SourceRules } from './discover-sources';
import { DiscoverSourcesRepository } from './discover-sources.repository';
import { DiscoverFrenchRepository } from './discover-french.repository';
import { checkBooks, type BookChecksRun } from './discover-book-checks';
import { readGenreShelves, readTopLists, type ListRun } from './discover-list-pass';
import { TitleMatcher } from './discover-title-matcher';
import {
  DiscoverChallengeError,
  DiscoverFetcher,
  isStop,
  DiscoverThrottledError,
  defaultFetchDeps,
  type DiscoverFetchDeps,
  type DiscoverPoliteness,
} from './discover-fetcher';
import { choiceIndexKey, fetchPrizeFeed, fetchTrendingFeed, prizeFeedKey, trendingFeedKey, type FeedResult } from './discover-feeds';
import { DiscoverHistoryRepository } from './discover-history.repository';
import { DiscoverListsRepository } from './discover-lists.repository';
import { localDate, planNight } from './discover-night-plan';
import { DiscoverPace, DiscoverPausedError } from './discover-pace';
import { DiscoverPageCache } from './discover-page-cache';
import { chartFeedKey, datedFeedKey, fetchChartFeed, fetchDatedFeed } from './discover-source-feeds';
import { CHART_FEEDS, DISCOVER_HISTORY } from './discover-sources.config';
import { DiscoverRepository } from './discover.repository';
import { DiscoverPassTracker } from './discover-pass-tracker';
import { DiscoverSourceStops } from './discover-source-stops';

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** A bot check or a run of refusals: Goodreads is paused for everyone. */
function pausesGoodreads(err: unknown): err is DiscoverChallengeError | DiscoverThrottledError {
  return err instanceof DiscoverChallengeError || err instanceof DiscoverThrottledError;
}

/** What a pass did besides reading lists, kept as it goes: book-check requests and orphan items removed. */
interface PassWork {
  checks: number;
  orphans: number;
}

/** The Discover feeds, refreshed one polite request at a time. One run at a time; the nightly job and the admin button share it. */
@Injectable()
export class DiscoverRefreshService {
  private readonly logger = new Logger(DiscoverRefreshService.name);
  /** Swapped in tests so nothing really waits or leaves the box. */
  fetchDeps: DiscoverFetchDeps = defaultFetchDeps;
  politeness: DiscoverPoliteness = DISCOVER_POLITENESS;
  /** The admin's source settings for the run going on: a source turned off is not read. */
  private rules: SourceRules = ALL_SOURCES_ON;

  constructor(
    private readonly repo: DiscoverRepository,
    private readonly lists: DiscoverListsRepository,
    private readonly history: DiscoverHistoryRepository,
    private readonly pace: DiscoverPace,
    private readonly cache: DiscoverPageCache,
    private readonly french: DiscoverFrenchRepository,
    private readonly holdings: DiscoverHoldingsRepository,
    private readonly sources: DiscoverSourcesRepository,
    private readonly tracker: DiscoverPassTracker,
    private readonly stops: DiscoverSourceStops,
  ) {}

  status(): DiscoverRefreshStatus {
    return this.tracker.status();
  }

  /** Starts a run in the background and answers at once; a run already going is left alone. */
  start(full: boolean, requestedBy: number | null = null): DiscoverRefreshStatus {
    void this.launch(full ? 'full' : 'nightly', requestedBy);
    return this.status();
  }

  /**
   * Starts a pass of this kind in the background. Answers true once its run exists, false when none started: a pass
   * already running, the slow sources both off, or the run could not be written.
   */
  async launch(kind: DiscoverRefreshRunKind, requestedBy: number | null): Promise<boolean> {
    let answer!: (started: boolean) => void;
    const started = new Promise<boolean>((resolve) => (answer = resolve));
    const opened = () => answer(true);
    const pass = kind === 'slow' ? this.slowPass(requestedBy, opened) : this.run(kind === 'full', requestedBy, opened);
    void pass
      .catch((err: unknown) =>
        this.logger.error(
          `[discover.refresh] [fail] kind=${kind} errorClass=${err instanceof Error ? err.constructor.name : 'Error'} error="${sanitizeLogValue(message(err))}" - refresh not started`,
        ),
      )
      .finally(() => answer(false));
    return await started;
  }

  /**
   * Every night: the site-wide and France charts, the weekly genre pages, the dated pages and the top
   * lists. Twice a week the genre catalogues, new releases and popular shelves. Awards as their plan says.
   * Charts come first so a stopped pass never costs a night of chart history.
   */
  async run(full: boolean, requestedBy: number | null = null, opened?: () => void): Promise<DiscoverRefreshStatus> {
    const fetcher = new DiscoverFetcher(this.fetchDeps, this.politeness, this.pace);
    return await this.pass(full ? 'full' : 'nightly', requestedBy, fetcher, (work) => this.nightly(fetcher, full, work), opened);
  }

  /**
   * The slow slot, at another hour than the nightly pass: the French sites that refused a burst (nooSFere,
   * Livraddict), each turned on in the settings, a few pages 30 s apart. One pass at a time: skipped while another runs.
   */
  async slowPass(requestedBy: number | null = null, opened?: () => void): Promise<DiscoverRefreshStatus> {
    const rules = sourceRules(await this.sources.settings());
    if (!rules.enabled(NOOSFERE_FEED_KEY) && !rules.enabled(livraddictFeedKey('fantasy'))) return this.status();
    const fetcher = new DiscoverFetcher(this.fetchDeps, { ...this.politeness, ...SLOW_SOURCES.politeness }, this.pace);
    return await this.pass('slow', requestedBy, fetcher, () => this.slow(fetcher, rules), opened);
  }

  /** One pass at a time, recorded as a run for the Jobs page through the tracker. */
  private async pass(
    kind: DiscoverRefreshRunKind,
    requestedBy: number | null,
    fetcher: DiscoverFetcher,
    body: (work: PassWork) => Promise<void>,
    opened?: () => void,
  ): Promise<DiscoverRefreshStatus> {
    const deps = this.fetchDeps;
    const startedAt = deps.now();
    if (!this.tracker.claim(startedAt)) return this.status();
    const work: PassWork = { checks: 0, orphans: 0 };
    try {
      await this.tracker.open(kind, requestedBy);
      opened?.();
      this.logger.log(`[discover.refresh] [start] runId=${this.tracker.runId} kind=${kind} requestedBy=${requestedBy} - refresh started`);
      try {
        await body(work);
      } catch (err) {
        if (!isStop(err)) throw err;
        await this.halt(err);
      }
      const done = this.tracker.status();
      this.logger.log(
        `[discover.refresh] [end] runId=${this.tracker.runId} kind=${kind} durationMs=${deps.now() - startedAt} requests=${fetcher.requests} checks=${work.checks} ok=${done.feedsOk} failed=${done.feedsFailed} stopped=${this.tracker.stopCode} orphans=${work.orphans} - refresh ended`,
      );
    } catch (err) {
      this.tracker.crashed(err);
      this.logger.error(
        `[discover.refresh] [fail] runId=${this.tracker.runId} kind=${kind} durationMs=${deps.now() - startedAt} errorClass=${err instanceof Error ? err.constructor.name : 'Error'} error="${sanitizeLogValue(message(err))}" - refresh crashed`,
      );
    } finally {
      this.cache.clear();
    }
    return await this.tracker.close(deps.now(), fetcher.requests + work.checks, kind, startedAt);
  }

  /** A site stopped the pass. Goodreads is paused at once, before any clean-up, so nothing else reaches it meanwhile. */
  private async halt(err: Error): Promise<void> {
    this.tracker.stopped(err);
    if (pausesGoodreads(err)) await this.stops.pauseGoodreads(err, this.fetchDeps.now(), this.tracker.runId);
  }

  /** The nightly (or full) feeds, then the book checks and the clean-up. A stop is recorded at once and ends the reading, not the clean-up. */
  private async nightly(fetcher: DiscoverFetcher, full: boolean, work: PassWork): Promise<void> {
    const deps = this.fetchDeps;
    const startedAt = deps.now();
    const snapshotDate = localDate(startedAt);
    let stopped = false;
    try {
      if (this.pace.isPaused(startedAt)) throw new DiscoverPausedError(this.pace.pausedUntil);
      this.rules = sourceRules(await this.sources.settings());
      const feeds = await this.repo.listFeeds();
      const plan = planNight(feeds, startedAt, full);
      const french = this.frenchPass(fetcher);
      for (const chart of CHART_FEEDS) {
        await this.feed(fetcher, chartFeedKey(chart.country, chart.period), () => fetchChartFeed(fetcher, chart.country, chart.period), snapshotDate);
      }
      await french.apple(snapshotDate);
      const googleKey = await this.sources.googleBooksKey();
      if (googleKey && this.rules.enabled(googleBooksFeedKey('fantasy'))) await french.googleBooks(googleKey, deps.now());
      for (const genre of TRENDING_GENRES)
        await this.feed(fetcher, trendingFeedKey(genre.slug), () => fetchTrendingFeed(fetcher, genre.slug, genre.tab), snapshotDate);
      for (const period of ['month', 'year'] as const)
        await this.feed(fetcher, datedFeedKey(period), () => fetchDatedFeed(fetcher, period, new Date(startedAt)));
      const fromYear = new Date(deps.now()).getFullYear() - DISCOVER_OPTIONS.awardYearsKept + 1;
      if (plan.periodic) {
        await readGenreShelves(fetcher, this.listRun(fetcher));
        await french.wikiPrizes(fromYear);
      }
      await french.paris(new Map(feeds.map((feed) => [feed.feedKey, feed.lastSuccessAt])), deps.now(), full);
      await readTopLists(fetcher, this.listRun(fetcher));
      if (plan.awards === 'full' && this.rules.enabled(choiceIndexKey(0)))
        await readChoiceAwards(fetcher, new Date(deps.now()).getFullYear(), {
          repo: this.repo,
          feed: (key, load) => this.feed(fetcher, key, load),
          fail: (key, err) => this.fail(key, err),
        });
      for (const prize of plan.awards === 'full' ? ALL_PRIZES : plan.awards)
        await this.feed(fetcher, prizeFeedKey(prize), () => fetchPrizeFeed(fetcher, prize, fromYear));
    } catch (err) {
      if (!isStop(err)) throw err;
      await this.halt(err);
      stopped = true;
    }
    if (!stopped) work.checks = await checkBooks(this.checksRun());
    await this.history.prune(localDate(startedAt - DISCOVER_HISTORY.keepDays * 86_400_000));
    work.orphans = await this.repo.deleteOrphanItems();
  }

  private async slow(fetcher: DiscoverFetcher, rules: SourceRules): Promise<void> {
    this.rules = rules;
    const french = this.frenchPass(fetcher, SLOW_SOURCES.lookups);
    const now = this.fetchDeps.now();
    if (this.rules.enabled(NOOSFERE_FEED_KEY)) await french.noosfere(new Date(now));
    const feeds = await this.repo.listFeeds();
    if (this.rules.enabled(livraddictFeedKey('fantasy')))
      await french.livraddict(new Map(feeds.map((feed) => [feed.feedKey, feed.lastSuccessAt])), now);
  }

  private frenchPass(fetcher: DiscoverFetcher, lookups?: number): DiscoverFrenchPass {
    const now = () => this.fetchDeps.now();
    return new DiscoverFrenchPass(
      fetcher,
      new TitleMatcher(fetcher, this.french, now, lookups),
      this.french,
      this.stops,
      (key, load, date) => this.feed(fetcher, key, load, date),
      now,
      this.tracker.runId,
    );
  }

  /** What the book checks read, taken when they start, as every other step of the pass reads the service's clock. */
  private checksRun(): BookChecksRun {
    return {
      fetchDeps: this.fetchDeps,
      politeness: this.politeness,
      pace: this.pace,
      holdings: this.holdings,
      store: this.french,
      stops: this.stops,
      runId: this.tracker.runId,
      logger: this.logger,
    };
  }

  private listRun(fetcher: DiscoverFetcher): ListRun {
    return {
      repo: this.repo,
      lists: this.lists,
      enabled: (key) => this.rules.enabled(key),
      feed: (key, load) => this.feed(fetcher, key, load),
      fail: (key, err) => this.fail(key, err),
      feedOk: () => this.tracker.feedOk(),
      report: () => this.tracker.report(fetcher.requests),
    };
  }

  /** One feed: stored when it parsed enough rows, otherwise yesterday's rows stay and the error is noted. */
  private async feed(fetcher: DiscoverFetcher, feedKey: string, load: () => Promise<FeedResult>, snapshotDate?: string): Promise<boolean> {
    if (!this.rules.enabled(feedKey)) return false;
    try {
      const result = await load();
      const books = new Set(result.entries.map((entry) => entry.book.goodreadsId)).size;
      if (books < (result.minBooks ?? DISCOVER_POLITENESS.minRowsPerFeed)) {
        await this.fail(feedKey, new Error(`only ${books} books parsed`));
        return false;
      }
      await this.repo.replaceFeed(result, new Date(this.fetchDeps.now()), { snapshotDate });
      this.tracker.feedOk();
      return true;
    } catch (err) {
      await this.fail(feedKey, err);
      if (isStop(err)) throw err;
      return false;
    } finally {
      await this.tracker.report(fetcher.requests);
    }
  }

  /** Counts and notes a failed feed. A failed write of that note is logged and never decides the pass, so a site's stop still reaches it. */
  private async fail(feedKey: string, err: unknown): Promise<void> {
    this.tracker.feedFailed();
    this.logger.warn(`[discover.refresh] [fail] feed=${feedKey} - ${message(err)}`);
    await this.repo.markFeedFailed(feedKey, message(err)).catch((writeErr: unknown) => {
      this.logger.warn(
        `[discover.refresh_feed] [fail] feed=${feedKey} errorClass=${writeErr instanceof Error ? writeErr.constructor.name : 'Error'} error="${sanitizeLogValue(message(writeErr))}" - failed feed not saved`,
      );
    });
  }
}
