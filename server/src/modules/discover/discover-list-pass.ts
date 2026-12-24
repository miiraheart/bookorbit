import { DISCOVER_POLITENESS } from './discover.config';
import type { FeedResult } from './discover-feeds';
import { isStop, type DiscoverFetcher } from './discover-fetcher';
import { topListsOf, type DiscoverListsRepository } from './discover-lists.repository';
import {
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
import { DISCOVER_LISTS, GENRE_SOURCES } from './discover-sources.config';
import type { DiscoverRepository } from './discover.repository';

/** What reading the genre shelves and lists needs from the pass going on. */
export interface ListRun {
  repo: Pick<DiscoverRepository, 'markFeedOk'>;
  lists: Pick<DiscoverListsRepository, 'all' | 'replaceCatalogue' | 'markFetched'>;
  enabled: (feedKey: string) => boolean;
  feed: (feedKey: string, load: () => Promise<FeedResult>) => Promise<boolean>;
  fail: (feedKey: string, err: unknown) => Promise<void>;
  feedOk: () => void;
  report: () => Promise<void>;
}

/** Each genre's list catalogue first, so tonight's top lists come from it, then its new releases and popular shelf. */
export async function readGenreShelves(fetcher: DiscoverFetcher, run: ListRun): Promise<void> {
  for (const source of GENRE_SOURCES) {
    const key = listCatalogueKey(source.tab);
    if (!run.enabled(key)) continue;
    try {
      const lists = await fetchListCatalogue(fetcher, source.slug);
      if (lists.length < DISCOVER_POLITENESS.minRowsPerFeed) throw new Error(`only ${lists.length} lists parsed`);
      await run.lists.replaceCatalogue(source.tab, lists);
      await run.repo.markFeedOk(key, lists.length);
      run.feedOk();
    } catch (err) {
      await run.fail(key, err);
      if (isStop(err)) throw err;
    } finally {
      await run.report();
    }
  }
  for (const source of GENRE_SOURCES) {
    await run.feed(newFeedKey(source.slug), () => fetchNewReleasesFeed(fetcher, source.slug, source.tab));
    await run.feed(popularFeedKey(source.slug), () => fetchPopularShelfFeed(fetcher, source.slug, source.tab));
  }
}

/** The first page of each genre's best placed lists; a list in two genres is read once. */
export async function readTopLists(fetcher: DiscoverFetcher, run: ListRun): Promise<void> {
  const stored = await run.lists.all();
  const seen = new Set<string>();
  for (const source of GENRE_SOURCES) {
    for (const list of topListsOf(stored, source.tab, DISCOVER_LISTS.topPerTab)) {
      if (seen.has(list.id)) continue;
      seen.add(list.id);
      const read: { page: ListPageResult | null } = { page: null };
      const kept = await run.feed(listFeedKey(list.id), async () => {
        read.page = await fetchListPage(fetcher, list, 1);
        return read.page.feed;
      });
      if (kept && read.page) await run.lists.markFetched(list.id, 1, read.page.hasMore, read.page.header);
    }
  }
}
