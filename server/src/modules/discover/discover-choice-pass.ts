import { DISCOVER_OPTIONS } from './discover.config';
import { choiceFeedKey, choiceIndexKey, fetchChoiceFeed, fetchChoiceIndex, type FeedResult } from './discover-feeds';
import { isStop, type DiscoverFetcher } from '../goodreads-http/discover-fetcher';
import type { DiscoverRepository } from './discover.repository';

/** What reading the Choice Awards needs from the run going on. */
export interface ChoiceRun {
  repo: Pick<DiscoverRepository, 'markFeedOk' | 'listFeeds' | 'deleteFeeds'>;
  feed: (feedKey: string, load: () => Promise<FeedResult>) => Promise<boolean>;
  fail: (feedKey: string, err: unknown) => Promise<void>;
}

/**
 * The newest Choice years Goodreads has, as many as kept. Once they are known, older years' feeds are dropped.
 * Finding none is noted on this year's index, which also dates the pass.
 */
export async function readChoiceAwards(fetcher: DiscoverFetcher, currentYear: number, run: ChoiceRun): Promise<void> {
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
      await run.fail(choiceIndexKey(year), err);
      return;
    }
    if (!links) continue;
    kept.push(year);
    await run.repo.markFeedOk(choiceIndexKey(year), links.length);
    for (const link of links) {
      await run.feed(choiceFeedKey(year, link.category), () => fetchChoiceFeed(fetcher, year, link, DISCOVER_OPTIONS.choiceNominees));
    }
  }
  if (kept.length === 0) await run.fail(choiceIndexKey(currentYear), new Error('no Choice Awards index found'));
  if (kept.length < DISCOVER_OPTIONS.choiceYearsKept) return;
  const stale = (await run.repo.listFeeds())
    .map((feed) => feed.feedKey)
    .filter((key) => /^gr:choice:\d{4}/.test(key) && !kept.some((year) => key.startsWith(choiceIndexKey(year))));
  await run.repo.deleteFeeds(stale);
}
