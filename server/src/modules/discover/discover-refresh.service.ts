import { Injectable, Logger } from '@nestjs/common';
import type { DiscoverRefreshStatus, DiscoverSourceKey } from '@bookorbit/types';

import { DISCOVER_OPTIONS, DISCOVER_POLITENESS, TRENDING_GENRES } from './discover.config';
import { ALL_PRIZES, DISCOVER_MATCHING } from './discover-french.config';
import { readChoiceAwards } from './discover-choice-pass';
import { DiscoverFrenchPass } from './discover-french-pass';
import { appleFeedKey } from './discover-apple.config';
import { BNF_FEED_KEYS, BNF_LIMITS } from './discover-bnf.config';
import { googleBooksFeedKey } from './discover-google-books.config';
import { NOOSFERE_FEED_KEY, SLOW_SOURCES } from './discover-noosfere.config';
import { livraddictFeedKey } from './discover-reader-lists.config';
import { DiscoverHoldingsRepository } from './discover-holdings.repository';
import { ALL_SOURCES_ON, onlySource, SLOW_SOURCE_KEYS, sourceOf, sourceRules, type SourceRules } from './discover-sources';
import { DiscoverSourcesRepository } from './discover-sources.repository';
import { DISCOVER_OWNERSHIP } from './discover-holdings';
import { settleOwnership } from './discover-ownership-pass';
import { proxiesByHost } from './discover-source-proxy';
import { DiscoverCoverService, type CoverPrune } from './discover-cover.service';
import { DiscoverFrenchRepository } from './discover-french.repository';
import { TitleMatcher } from './discover-title-matcher';
import {
  DiscoverChallengeError,
  DiscoverFetcher,
  isGoodreadsStop,
  isStop,
  DiscoverThrottledError,
  defaultFetchDeps,
  type DiscoverFetchDeps,
  type DiscoverPoliteness,
} from './discover-fetcher';
import { choiceIndexKey, fetchPrizeFeed, fetchTrendingFeed, prizeFeedKey, trendingFeedKey, type FeedResult } from './discover-feeds';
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
    source: null,
    feedsPlanned: 0,
    currentSource: null,
    doneSources: [],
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
    private readonly covers: DiscoverCoverService,
  ) {}

  status(): DiscoverRefreshStatus {
    return { ...this.state, doneSources: [...this.state.doneSources] };
  }

  /**
   * Starts a run in the background and answers at once; a run already going is left alone. With `only`, the run
   * reads that one source's feeds (slow sources included, at their own pace) and no book checks.
   */
  start(full: boolean, only?: DiscoverSourceKey): DiscoverRefreshStatus {
    if (!this.state.running) {
      void this.run(full, only).catch((err: unknown) => this.logger.error(`[discover.refresh] [fail] - ${message(err)}`));
    }
    return this.status();
  }

  /**
   * Every night: the site-wide and France charts, the weekly genre pages, the dated pages and the top
   * lists. Twice a week the genre catalogues, new releases and popular shelves. Awards as their plan says.
   * Charts come first so a stopped pass never costs a night of chart history.
   */
  async run(full: boolean, only?: DiscoverSourceKey): Promise<DiscoverRefreshStatus> {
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
      source: only ?? null,
      feedsPlanned: 0,
      currentSource: null,
      doneSources: [],
    };
    const startedAt = deps.now();
    let checks = 0;
    const snapshotDate = localDate(startedAt);
    let goodreadsStop: Error | null = this.pace.isPaused(startedAt) ? new DiscoverPausedError(this.pace.pausedUntil) : null;
    try {
      const settings = await this.sources.settings();
      fetcher.through(proxiesByHost(settings.proxies ?? {}));
      this.rules = sourceRules(settings);
      if (only) this.rules = onlySource(this.rules, only);
      const feeds = await this.repo.listFeeds();
      this.state.feedsPlanned = feeds.filter((feed) => this.rules.enabled(feed.feedKey)).length;
      const plan = planNight(feeds, startedAt, full);
      const matcher = new TitleMatcher(
        fetcher,
        this.french,
        () => deps.now(),
        full ? DISCOVER_MATCHING.lookupsPerRun : DISCOVER_MATCHING.lookupsPerNight,
      );
      const french = this.frenchPass(fetcher, matcher);
      const fromYear = new Date(deps.now()).getFullYear() - DISCOVER_OPTIONS.awardYearsKept + 1;
      const googleKey = await this.sources.googleBooksKey();
      const lastSuccess = new Map(feeds.map((feed) => [feed.feedKey, feed.lastSuccessAt]));
      /** Each step reads Goodreads or not; a Goodreads pause or refusal skips only the Goodreads steps. */
      const steps: [onGoodreads: boolean, read: () => Promise<unknown>][] = [
        [
          false,
          () =>
            only && SLOW_SOURCE_KEYS.has(only)
              ? this.readSlow(
                  new DiscoverFetcher(deps, { ...this.politeness, ...SLOW_SOURCES.politeness }, this.pace).through(
                    proxiesByHost(settings.proxies ?? {}),
                  ),
                  feeds,
                  proxiesByHost(settings.proxies ?? {}),
                )
              : Promise.resolve(),
        ],
        [
          true,
          async () => {
            for (const chart of CHART_FEEDS)
              await this.feed(
                fetcher,
                chartFeedKey(chart.country, chart.period),
                () => fetchChartFeed(fetcher, chart.country, chart.period),
                snapshotDate,
              );
          },
        ],
        [false, () => (this.rules.enabled(appleFeedKey('all')) ? french.apple(snapshotDate) : Promise.resolve())],
        [
          false,
          () => (googleKey && this.rules.enabled(googleBooksFeedKey('fantasy')) ? french.googleBooks(googleKey, deps.now()) : Promise.resolve()),
        ],
        [
          true,
          async () => {
            for (const genre of TRENDING_GENRES)
              await this.feed(fetcher, trendingFeedKey(genre.slug), () => fetchTrendingFeed(fetcher, genre.slug, genre.tab), snapshotDate);
            for (const period of ['month', 'year'] as const)
              await this.feed(fetcher, datedFeedKey(period), () => fetchDatedFeed(fetcher, period, new Date(startedAt)));
            if (plan.periodic) await this.periodic(fetcher);
          },
        ],
        [false, () => (plan.periodic ? french.wikiPrizes(fromYear) : Promise.resolve())],
        [false, () => french.paris(lastSuccess, deps.now(), full)],
        [
          true,
          async () => {
            await this.topLists(fetcher);
            if (plan.awards === 'full' && this.rules.enabled(choiceIndexKey(0)))
              await readChoiceAwards(fetcher, new Date(deps.now()).getFullYear(), {
                repo: this.repo,
                feed: (key, load) => this.feed(fetcher, key, load),
                fail: (key, err) => this.fail(key, err),
              });
            for (const prize of plan.awards === 'full' ? ALL_PRIZES : plan.awards)
              await this.feed(fetcher, prizeFeedKey(prize), () => fetchPrizeFeed(fetcher, prize, fromYear));
          },
        ],
      ];
      for (const [onGoodreads, read] of steps) {
        if (onGoodreads && goodreadsStop) continue;
        try {
          await read();
        } catch (err) {
          if (!isStop(err)) throw err;
          if (!isGoodreadsStop(err)) {
            this.state.stopReason = err.message;
            this.logger.warn(`[discover.refresh] [stop] requests=${fetcher.requests} - ${err.message}`);
            break;
          }
          goodreadsStop = err;
          if (!(err instanceof DiscoverPausedError)) this.pace.pause(deps.now() + DISCOVER_PAUSE_MS);
          this.logger.warn(`[discover.refresh] [goodreads-stop] requests=${fetcher.requests} - ${err.message}; other sources go on`);
        }
      }
      const refused = matcher.stoppedBy;
      if (refused && !goodreadsStop) {
        goodreadsStop = refused;
        if (!(refused instanceof DiscoverPausedError)) this.pace.pause(deps.now() + DISCOVER_PAUSE_MS);
      }
      if (goodreadsStop && !this.state.stopReason) this.state.stopReason = goodreadsStop.message;
      this.finishSource();
      if (!only && !goodreadsStop && !this.state.stopReason) checks = await this.checkBooks();
      await this.history.prune(localDate(startedAt - DISCOVER_HISTORY.keepDays * 86_400_000));
      const orphans = await this.repo.deleteOrphanItems();
      const covers = only ? null : await this.pruneCovers();
      this.logger.log(
        `[discover.refresh] [end] durationMs=${deps.now() - startedAt} requests=${fetcher.requests} checks=${checks} ok=${this.state.feedsOk} failed=${this.state.feedsFailed} orphans=${orphans} coversRemoved=${covers?.removed ?? 0}`,
      );
    } finally {
      this.state.requests = fetcher.requests + checks;
      this.state.finishedAt = new Date(deps.now()).toISOString();
      this.state.running = false;
      this.cache.clear();
    }
    return this.status();
  }

  /** The kept covers of books and lists that left Discover; a failure here leaves the covers for the next pass. */
  private async pruneCovers(): Promise<CoverPrune | null> {
    try {
      const [items, lists] = await Promise.all([this.repo.coverUrls(), this.lists.coverUrls()]);
      return await this.covers.prune([...items, ...lists]);
    } catch {
      return null;
    }
  }

  private frenchPass(fetcher: DiscoverFetcher, matcher: TitleMatcher): DiscoverFrenchPass {
    const now = () => this.fetchDeps.now();
    return new DiscoverFrenchPass(fetcher, matcher, this.french, (key, load, date) => this.feed(fetcher, key, load, date), now);
  }

  /**
   * The slow slot, at another hour than the nightly pass: the French sites that refused a burst (nooSFere,
   * Livraddict), each turned on in the settings, a few pages 30 s apart, then the BnF announcements on their
   * own request budget. Skipped while a pass runs.
   */
  async slowPass(): Promise<void> {
    if (this.state.running) return;
    const settings = await this.sources.settings();
    const fetcher = new DiscoverFetcher(this.fetchDeps, { ...this.politeness, ...SLOW_SOURCES.politeness }, this.pace).through(
      proxiesByHost(settings.proxies ?? {}),
    );
    this.rules = sourceRules(settings);
    try {
      await this.readSlow(fetcher, await this.repo.listFeeds(), proxiesByHost(settings.proxies ?? {}));
    } catch (err) {
      if (!isStop(err)) throw err;
      this.logger.warn(`[discover.refresh] [slow-stop] requests=${fetcher.requests} - ${err.message}`);
    } finally {
      this.cache.clear();
    }
  }

  /**
   * nooSFere and Livraddict, each when its rules let it, through the slow fetcher; then the BnF announcements on a
   * fetcher and request budget of their own, so they never spend the other two's, read even when those two stopped.
   */
  private async readSlow(
    fetcher: DiscoverFetcher,
    feeds: readonly { feedKey: string; lastSuccessAt: Date | null }[],
    proxies: ReadonlyMap<string, string>,
  ): Promise<void> {
    const french = this.frenchPass(fetcher, new TitleMatcher(fetcher, this.french, () => this.fetchDeps.now(), SLOW_SOURCES.lookups));
    const now = this.fetchDeps.now();
    const failed = await (async () => {
      if (this.rules.enabled(NOOSFERE_FEED_KEY)) await french.noosfere(new Date(now));
      if (this.rules.enabled(livraddictFeedKey('fantasy')))
        await french.livraddict(new Map(feeds.map((feed) => [feed.feedKey, feed.lastSuccessAt])), now);
    })().then(
      () => null,
      (err: unknown) => (err instanceof Error ? err : new Error(String(err))),
    );
    if (this.rules.enabled(BNF_FEED_KEYS.recent)) {
      const own = new DiscoverFetcher(this.fetchDeps, { ...this.politeness, ...BNF_LIMITS.politeness }, this.pace).through(proxies);
      await this.frenchPass(own, new TitleMatcher(own, this.french, () => this.fetchDeps.now(), SLOW_SOURCES.lookups)).bnf(new Date(now));
    }
    if (failed) throw failed;
  }

  /** The source a feed belongs to becomes the one being read; the one before it is done. */
  private reading(feedKey: string): void {
    const source = sourceOf(feedKey);
    if (!source || source === this.state.currentSource) return;
    this.finishSource();
    this.state.currentSource = source;
  }

  private finishSource(): void {
    const done = this.state.currentSource;
    if (done && !this.state.doneSources.includes(done)) this.state.doneSources = [...this.state.doneSources, done];
    this.state.currentSource = null;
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
      this.reading(key);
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

  /** One feed: stored when it parsed enough rows, otherwise yesterday's rows stay and the error is noted. */
  private async feed(fetcher: DiscoverFetcher, feedKey: string, load: () => Promise<FeedResult>, snapshotDate?: string): Promise<boolean> {
    if (!this.rules.enabled(feedKey)) return false;
    this.reading(feedKey);
    try {
      const result = await load();
      const books = new Set(result.entries.map((entry) => entry.book.goodreadsId)).size;
      if (books < (result.minBooks ?? DISCOVER_POLITENESS.minRowsPerFeed)) {
        await this.fail(feedKey, new Error(`only ${books} books parsed`));
        return false;
      }
      await this.repo.replaceFeed(result, new Date(this.fetchDeps.now()), {
        snapshotDate,
        titleSource: sourceOf(feedKey) ?? undefined,
        sourceOrder: this.rules.order,
      });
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
