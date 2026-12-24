import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import type { DiscoverRefreshStatus } from '@bookorbit/types';

import { CronTime } from 'cron';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { SYSTEM_TIME_ZONE } from '../../common/utils/timezone.utils';
import type { DiscoverRefreshRunKind } from '../../db/schema';

import { DISCOVER_OPTIONS, DISCOVER_POLITENESS, TRENDING_GENRES } from './discover.config';
import { ALL_PRIZES } from './discover-french.config';
import { readChoiceAwards } from './discover-choice-pass';
import { DiscoverFrenchPass } from './discover-french-pass';
import { googleBooksFeedKey } from './discover-google-books.config';
import { NOOSFERE_FEED_KEY, SLOW_SOURCES } from './discover-noosfere.config';
import { livraddictFeedKey } from './discover-reader-lists.config';
import { DiscoverHoldingsRepository } from './discover-holdings.repository';
import { ALL_SOURCES_ON, SLOW_SOURCE_KEYS, sourceOf, sourceRules, type SourceRules } from './discover-sources';
import { DiscoverSourcesRepository } from './discover-sources.repository';
import { DISCOVER_OWNERSHIP } from './discover-holdings';
import { settleOwnership } from './discover-ownership-pass';
import { DiscoverFrenchRepository } from './discover-french.repository';
import { CHECKS_STOP, sourceStop, stopSource, type SourceStop } from './discover-source-stops';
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
import { DiscoverListsRepository, topListsOf } from './discover-lists.repository';
import { localDate, plannedFeedCount, planNight } from './discover-night-plan';
import { DiscoverPace, DiscoverPausedError } from './discover-pace';
import { DiscoverPageCache } from './discover-page-cache';
import {
  chartFeedKey,
  datedFeedKey,
  fetchChartFeed,
  fetchDatedFeed,
  fetchListCatalogue,
  fetchListPage,
  fetchNewReleasesFeed,
  fetchPopularShelfFeed,
  listCatalogueKey,
  listFeedKey,
  newFeedKey,
  popularFeedKey,
  type ListPageResult,
} from './discover-source-feeds';
import { CHART_FEEDS, DISCOVER_HISTORY, DISCOVER_LISTS, DISCOVER_PAUSE_MS, GENRE_SOURCES, DISCOVER_NIGHTLY_CRON } from './discover-sources.config';
import { DiscoverRepository } from './discover.repository';
import { DiscoverPassTracker } from './discover-pass-tracker';

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** A bot check or a run of refusals: Goodreads is paused for everyone. */
function pausesGoodreads(err: unknown): boolean {
  return err instanceof DiscoverChallengeError || err instanceof DiscoverThrottledError;
}

/** What a pass did besides reading lists, kept as it goes: book-check requests and orphan items removed. */
interface PassWork {
  checks: number;
  orphans: number;
}

/** The Discover feeds, refreshed one polite request at a time. One run at a time; the nightly job and the admin button share it. */
/** nooSFere and Livraddict are read only in the slow slot, never in the nightly pass. */
function isSlowFeed(feedKey: string): boolean {
  const source = sourceOf(feedKey);
  return source !== null && SLOW_SOURCE_KEYS.has(source);
}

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
  ) {}

  /** The pass as this process counts it, returned by `run` and `slowPass`; pages read `latest()`. */
  status(): DiscoverRefreshStatus {
    return this.tracker.status();
  }

  /** The newest pass as its run row says: the one read path of the page, Settings and the admin button. */
  async latest(): Promise<DiscoverRefreshStatus | null> {
    return await this.tracker.latest();
  }

  /** The admin button's read: the newest pass, or the idle state before the first one, so the answer is never empty. */
  async adminStatus(): Promise<DiscoverRefreshStatus> {
    return (await this.latest()) ?? this.status();
  }

  /**
   * "Refresh now": starts a full pass and answers from its run row once it has one. With a pass already running it
   * answers with that one; when no pass started at all (the run could not be written) it says so instead of
   * answering with the last pass as if it had just begun.
   */
  async startAndRead(requestedBy: number): Promise<DiscoverRefreshStatus> {
    const started = await this.launch('full', requestedBy);
    const latest = await this.latest();
    if (latest && (started || latest.running)) return latest;
    throw new ServiceUnavailableException('The Discover refresh could not start');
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
        this.halt(err);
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
  private halt(err: Error): void {
    if (pausesGoodreads(err)) this.pace.pause(this.fetchDeps.now() + DISCOVER_PAUSE_MS);
    this.tracker.stopped(err);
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
      this.tracker.plan(plannedFeedCount(feeds, plan, (key) => this.rules.enabled(key) && !isSlowFeed(key)));
      const french = this.frenchPass(fetcher);
      for (const chart of CHART_FEEDS) {
        await this.feed(fetcher, chartFeedKey(chart.country, chart.period), () => fetchChartFeed(fetcher, chart.country, chart.period), snapshotDate);
      }
      await french.apple(snapshotDate);
      await this.tracker.finish('apple-fr');
      const googleKey = await this.sources.googleBooksKey();
      if (googleKey && this.rules.enabled(googleBooksFeedKey('fantasy'))) await french.googleBooks(googleKey, deps.now());
      await this.tracker.finish('google-books');
      for (const genre of TRENDING_GENRES)
        await this.feed(fetcher, trendingFeedKey(genre.slug), () => fetchTrendingFeed(fetcher, genre.slug, genre.tab), snapshotDate);
      for (const period of ['month', 'year'] as const)
        await this.feed(fetcher, datedFeedKey(period), () => fetchDatedFeed(fetcher, period, new Date(startedAt)));
      await this.tracker.finish('goodreads-charts');
      const fromYear = new Date(deps.now()).getFullYear() - DISCOVER_OPTIONS.awardYearsKept + 1;
      if (plan.periodic) {
        await this.periodic(fetcher);
        await french.wikiPrizes(fromYear);
        await this.tracker.finish('wikipedia-prizes');
      }
      await this.tracker.finish('goodreads-genres');
      await french.paris(new Map(feeds.map((feed) => [feed.feedKey, feed.lastSuccessAt])), deps.now(), full);
      await this.tracker.finish('paris');
      await this.topLists(fetcher);
      await this.tracker.finish('goodreads-lists');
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
      this.halt(err);
      stopped = true;
    }
    if (!stopped) {
      await this.tracker.finishFeeds();
      work.checks = await this.checkBooks();
    }
    await this.history.prune(localDate(startedAt - DISCOVER_HISTORY.keepDays * 86_400_000));
    work.orphans = await this.repo.deleteOrphanItems();
  }

  private async slow(fetcher: DiscoverFetcher, rules: SourceRules): Promise<void> {
    this.rules = rules;
    const french = this.frenchPass(fetcher, SLOW_SOURCES.lookups);
    const now = this.fetchDeps.now();
    const feeds = await this.repo.listFeeds();
    this.tracker.plan(feeds.filter((feed) => this.rules.enabled(feed.feedKey) && isSlowFeed(feed.feedKey)).length);
    if (this.rules.enabled(NOOSFERE_FEED_KEY)) await french.noosfere(new Date(now));
    if (this.rules.enabled(livraddictFeedKey('fantasy')))
      await french.livraddict(new Map(feeds.map((feed) => [feed.feedKey, feed.lastSuccessAt])), now);
    await this.tracker.finishFeeds();
  }

  private frenchPass(fetcher: DiscoverFetcher, lookups?: number): DiscoverFrenchPass {
    const now = () => this.fetchDeps.now();
    return new DiscoverFrenchPass(
      fetcher,
      new TitleMatcher(fetcher, this.french, now, lookups),
      this.french,
      (key, load, date) => this.feed(fetcher, key, load, date),
      now,
    );
  }

  /**
   * The book checks of `settleOwnership` after the pass, on their own allowance and wider spacing. Goodreads
   * challenges its book pages more readily than its lists and charts, so a challenge or throttle here stops only the
   * checks, until the next night: the pass keeps its result and the shared pace is not paused. Returns the requests
   * spent.
   */
  private async checkBooks(): Promise<number> {
    const now = this.fetchDeps.now();
    const budget = DISCOVER_OWNERSHIP.checksPerNight;
    this.logger.log(`[discover.checks] [start] budget=${budget} - book checks started`);
    let stopped: SourceStop | null;
    try {
      stopped = await sourceStop(this.french, CHECKS_STOP, now);
    } catch (err) {
      // An unreadable stop may be an active one: the checks wait rather than risk asking Goodreads during it.
      this.logFail('[discover.checks]', now, err, 'book checks skipped, their stop could not be read');
      return 0;
    }
    if (stopped) {
      this.logger.log(
        `[discover.checks] [end] durationMs=${this.fetchDeps.now() - now} skipped=true until=${stopped.until} reason="${sanitizeLogValue(stopped.reason)}" - book checks still stopped`,
      );
      return 0;
    }
    const fetcher = new DiscoverFetcher(
      this.fetchDeps,
      { ...this.politeness, spacingMs: Math.max(this.politeness.spacingMs, DISCOVER_OWNERSHIP.spacingMs), maxRequestsPerRun: budget },
      this.pace,
    );
    try {
      await settleOwnership(fetcher, this.holdings, this.french, now, budget);
      this.logger.log(`[discover.checks] [end] durationMs=${this.fetchDeps.now() - now} requests=${fetcher.requests} - book checks completed`);
    } catch (err) {
      // Nothing in the checks ends the pass: a site's stop is kept for the checks alone, anything else waits a night.
      const stopped = err instanceof DiscoverChallengeError || err instanceof DiscoverThrottledError;
      const saved = stopped ? await this.stopChecks(err.message) : false;
      this.logger.warn(
        `[discover.checks] [fail] durationMs=${this.fetchDeps.now() - now} requests=${fetcher.requests} stopped=${stopped} stopSaved=${saved} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(message(err))}" - book checks stopped, the pass stands`,
      );
    }
    return fetcher.requests;
  }

  /**
   * Stops the checks until the next nightly start after the stop itself, so checks that crossed that start are not
   * stopped only until a time already past. False when the stop could not be written.
   */
  private async stopChecks(reason: string): Promise<boolean> {
    const at = this.fetchDeps.now();
    const nextNight = new CronTime(DISCOVER_NIGHTLY_CRON, SYSTEM_TIME_ZONE).getNextDateFrom(new Date(at)).toMillis();
    try {
      await stopSource(this.french, CHECKS_STOP, at, reason, Math.min(DISCOVER_OWNERSHIP.stopMs, nextNight - at));
      return true;
    } catch (err) {
      this.logFail('[discover.checks_stop]', at, err, 'book checks stop not saved');
      return false;
    }
  }

  private logFail(event: string, startedAt: number, err: unknown, note: string): void {
    this.logger.warn(
      `${event} [fail] durationMs=${this.fetchDeps.now() - startedAt} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(message(err))}" - ${note}`,
    );
  }

  /** Each genre's list catalogue first, so tonight's top lists come from it, then its new releases and popular shelf. */
  private async periodic(fetcher: DiscoverFetcher): Promise<void> {
    for (const source of GENRE_SOURCES) {
      const key = listCatalogueKey(source.tab);
      if (!this.rules.enabled(key)) continue;
      await this.tracker.enter(sourceOf(key), fetcher.requests);
      try {
        const lists = await fetchListCatalogue(fetcher, source.slug);
        if (lists.length < DISCOVER_POLITENESS.minRowsPerFeed) throw new Error(`only ${lists.length} lists parsed`);
        await this.lists.replaceCatalogue(source.tab, lists);
        await this.repo.markFeedOk(key, lists.length);
        this.tracker.feedOk();
      } catch (err) {
        await this.fail(key, err);
        if (isStop(err)) throw err;
      } finally {
        await this.tracker.report(fetcher.requests);
      }
    }
    for (const source of GENRE_SOURCES) {
      await this.feed(fetcher, newFeedKey(source.slug), () => fetchNewReleasesFeed(fetcher, source.slug, source.tab));
      await this.feed(fetcher, popularFeedKey(source.slug), () => fetchPopularShelfFeed(fetcher, source.slug, source.tab));
    }
  }

  /** The first page of each genre's best placed lists; a list in two genres is read once. */
  private async topLists(fetcher: DiscoverFetcher): Promise<void> {
    const stored = await this.lists.all();
    const seen = new Set<string>();
    for (const source of GENRE_SOURCES) {
      for (const list of topListsOf(stored, source.tab, DISCOVER_LISTS.topPerTab)) {
        if (seen.has(list.id)) continue;
        seen.add(list.id);
        const read: { page: ListPageResult | null } = { page: null };
        const kept = await this.feed(fetcher, listFeedKey(list.id), async () => {
          read.page = await fetchListPage(fetcher, list, 1);
          return read.page.feed;
        });
        if (kept && read.page) await this.lists.markFetched(list.id, 1, read.page.hasMore, read.page.header);
      }
    }
  }

  /** One feed: stored when it parsed enough rows, otherwise yesterday's rows stay and the error is noted. */
  private async feed(fetcher: DiscoverFetcher, feedKey: string, load: () => Promise<FeedResult>, snapshotDate?: string): Promise<boolean> {
    if (!this.rules.enabled(feedKey)) return false;
    await this.tracker.enter(sourceOf(feedKey), fetcher.requests);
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
