import { Injectable, Logger } from '@nestjs/common';
import type { DiscoverRefreshStatus } from '@bookorbit/types';

import { DISCOVER_OPTIONS, DISCOVER_POLITENESS, TRENDING_GENRES } from './discover.config';
import { ALL_PRIZES } from './discover-french.config';
import { DiscoverFrenchPass } from './discover-french-pass';
import { NOOSFERE_FEED_KEY, SLOW_SOURCES } from './discover-noosfere.config';
import { livraddictFeedKey } from './discover-reader-lists.config';
import { DiscoverHoldingsRepository } from './discover-holdings.repository';
import { ALL_SOURCES_ON, sourceRules, type SourceRules } from './discover-sources';
import { DiscoverSourcesRepository } from './discover-sources.repository';
import { DISCOVER_OWNERSHIP } from './discover-holdings';
import { settleOwnership } from './discover-ownership-pass';
import { DiscoverFrenchRepository } from './discover-french.repository';
import { TitleMatcher } from './discover-title-matcher';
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
import { DiscoverHistoryRepository } from './discover-history.repository';
import { DiscoverListsRepository, topListsOf } from './discover-lists.repository';
import { localDate, planNight } from './discover-night-plan';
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
import { CHART_FEEDS, DISCOVER_HISTORY, DISCOVER_LISTS, DISCOVER_PAUSE_MS, GENRE_SOURCES } from './discover-sources.config';
import { DiscoverRepository } from './discover.repository';

/** Ends the whole pass: the feeds not reached keep yesterday's rows. */
function isStop(err: unknown): err is DiscoverChallengeError | DiscoverRequestCapError | DiscoverThrottledError | DiscoverPausedError {
  return (
    err instanceof DiscoverChallengeError ||
    err instanceof DiscoverRequestCapError ||
    err instanceof DiscoverThrottledError ||
    err instanceof DiscoverPausedError
  );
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
  ) {}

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
   * Every night: the site-wide and France charts, the weekly genre pages, the dated pages and the top
   * lists. Twice a week the genre catalogues, new releases and popular shelves. Awards as their plan says.
   * Charts come first so a stopped pass never costs a night of chart history.
   */
  async run(full: boolean): Promise<DiscoverRefreshStatus> {
    if (this.state.running) return this.status();
    const deps = this.fetchDeps;
    const fetcher = new DiscoverFetcher(deps, this.politeness, this.pace);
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
    let checks = 0;
    const snapshotDate = localDate(startedAt);
    try {
      try {
        if (this.pace.isPaused(startedAt)) throw new DiscoverPausedError(this.pace.pausedUntil);
        this.rules = sourceRules(await this.sources.settings());
        const feeds = await this.repo.listFeeds();
        const plan = planNight(feeds, startedAt, full);
        const french = this.frenchPass(fetcher);
        for (const chart of CHART_FEEDS) {
          await this.feed(
            fetcher,
            chartFeedKey(chart.country, chart.period),
            () => fetchChartFeed(fetcher, chart.country, chart.period),
            snapshotDate,
          );
        }
        await french.apple(snapshotDate);
        for (const genre of TRENDING_GENRES)
          await this.feed(fetcher, trendingFeedKey(genre.slug), () => fetchTrendingFeed(fetcher, genre.slug, genre.tab), snapshotDate);
        for (const period of ['month', 'year'] as const)
          await this.feed(fetcher, datedFeedKey(period), () => fetchDatedFeed(fetcher, period, new Date(startedAt)));
        const fromYear = new Date(deps.now()).getFullYear() - DISCOVER_OPTIONS.awardYearsKept + 1;
        if (plan.periodic) {
          await this.periodic(fetcher);
          await french.wikiPrizes(fromYear);
        }
        await french.paris(new Map(feeds.map((feed) => [feed.feedKey, feed.lastSuccessAt])), deps.now(), full);
        await this.topLists(fetcher);
        if (plan.awards === 'full' && this.rules.enabled(choiceIndexKey(0))) await this.choice(fetcher, new Date(deps.now()).getFullYear());
        for (const prize of plan.awards === 'full' ? ALL_PRIZES : plan.awards)
          await this.feed(fetcher, prizeFeedKey(prize), () => fetchPrizeFeed(fetcher, prize, fromYear));
      } catch (err) {
        if (!isStop(err)) throw err;
        if (err instanceof DiscoverChallengeError || err instanceof DiscoverThrottledError) this.pace.pause(deps.now() + DISCOVER_PAUSE_MS);
        this.state.stopReason = err.message;
        this.logger.warn(`[discover.refresh] [stop] requests=${fetcher.requests} - ${err.message}`);
      }
      if (!this.state.stopReason) checks = await this.checkBooks();
      await this.history.prune(localDate(startedAt - DISCOVER_HISTORY.keepDays * 86_400_000));
      const orphans = await this.repo.deleteOrphanItems();
      this.logger.log(
        `[discover.refresh] [end] durationMs=${deps.now() - startedAt} requests=${fetcher.requests} checks=${checks} ok=${this.state.feedsOk} failed=${this.state.feedsFailed} orphans=${orphans}`,
      );
    } finally {
      this.state.requests = fetcher.requests + checks;
      this.state.finishedAt = new Date(deps.now()).toISOString();
      this.state.running = false;
      this.cache.clear();
    }
    return this.status();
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
   * The slow slot, at another hour than the nightly pass: the French sites that refused a burst (nooSFere,
   * Livraddict), each turned on in the settings, a few pages 30 s apart. Skipped while a pass runs.
   */
  async slowPass(): Promise<void> {
    if (this.state.running) return;
    const fetcher = new DiscoverFetcher(this.fetchDeps, { ...this.politeness, ...SLOW_SOURCES.politeness }, this.pace);
    this.rules = sourceRules(await this.sources.settings());
    const french = this.frenchPass(fetcher, SLOW_SOURCES.lookups);
    const now = this.fetchDeps.now();
    try {
      if (this.rules.enabled(NOOSFERE_FEED_KEY)) await french.noosfere(new Date(now));
      const feeds = await this.repo.listFeeds();
      if (this.rules.enabled(livraddictFeedKey('fantasy')))
        await french.livraddict(new Map(feeds.map((feed) => [feed.feedKey, feed.lastSuccessAt])), now);
    } catch (err) {
      if (!isStop(err)) throw err;
      this.logger.warn(`[discover.refresh] [slow-stop] requests=${fetcher.requests} - ${err.message}`);
    } finally {
      this.cache.clear();
    }
  }

  /** The book checks of `settleOwnership` on their own allowance, after the pass; a stop here ends only the checks. Returns the requests spent. */
  private async checkBooks(): Promise<number> {
    const budget = DISCOVER_OWNERSHIP.checksPerNight;
    const fetcher = new DiscoverFetcher(this.fetchDeps, { ...this.politeness, maxRequestsPerRun: budget }, this.pace);
    try {
      await settleOwnership(fetcher, this.holdings, this.french, this.fetchDeps.now(), budget);
    } catch (err) {
      if (!isStop(err)) throw err;
      if (err instanceof DiscoverChallengeError || err instanceof DiscoverThrottledError) this.pace.pause(this.fetchDeps.now() + DISCOVER_PAUSE_MS);
      this.state.stopReason = err.message;
      this.logger.warn(`[discover.refresh] [stop] checks=${fetcher.requests} - ${err.message}`);
    }
    return fetcher.requests;
  }

  /** Each genre's list catalogue first, so tonight's top lists come from it, then its new releases and popular shelf. */
  private async periodic(fetcher: DiscoverFetcher): Promise<void> {
    for (const source of GENRE_SOURCES) {
      const key = listCatalogueKey(source.tab);
      if (!this.rules.enabled(key)) continue;
      try {
        const lists = await fetchListCatalogue(fetcher, source.slug);
        if (lists.length < DISCOVER_POLITENESS.minRowsPerFeed) throw new Error(`only ${lists.length} lists parsed`);
        await this.lists.replaceCatalogue(source.tab, lists);
        await this.repo.markFeedOk(key, lists.length);
        this.state.feedsOk += 1;
      } catch (err) {
        await this.fail(key, err);
        if (isStop(err)) throw err;
      } finally {
        this.state.requests = fetcher.requests;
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
      this.state.feedsOk += 1;
      return true;
    } catch (err) {
      await this.fail(feedKey, err);
      if (isStop(err)) throw err;
      return false;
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
