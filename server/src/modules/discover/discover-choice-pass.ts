import { DISCOVER_OPTIONS } from './discover.config';
import { choiceFeedKey, choiceIndexKey, fetchChoiceFeed, fetchChoiceIndex, type FeedResult } from './discover-feeds';
import { isStop, type DiscoverFetcher } from './discover-fetcher';
import type { DiscoverRepository } from './discover.repository';

/** What reading the Choice Awards needs from the run going on. */
export interface ChoiceRun {
  repo: Pick<DiscoverRepository, 'markFeedOk' | 'listFeeds' | 'deleteFeeds'>;
  feed: (feedKey: string, load: () => Promise<FeedResult>) => Promise<boolean>;
  fail: (feedKey: string, err: unknown) => Promise<void>;
}

const CHOICE_KEY_RE = /^gr:choice:(\d{4})/;

function yearOf(feedKey: string): number {
  return Number(CHOICE_KEY_RE.exec(feedKey)?.[1] ?? 0);
}

/**
 * The newest Choice years Goodreads has, as many as kept. Once they are known, feeds of years older than
 * all kept ones are dropped; a newer year is never dropped, so a current year whose index lists no
 * categories (a changed page, not a missing year) keeps its feeds and is noted as failed.
 * Finding none is noted on this year's index, which also dates the pass. An index is marked read only
 * once its categories were read, so a pass stopped half way is retried.
 */
export async function readChoiceAwards(fetcher: DiscoverFetcher, currentYear: number, run: ChoiceRun): Promise<void> {
  const stored = (await run.repo.listFeeds()).map((feed) => feed.feedKey).filter((key) => CHOICE_KEY_RE.test(key));
  const kept: number[] = [];
  let noted = false;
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
    if (!links) {
      if (stored.some((key) => key.startsWith(`${choiceIndexKey(year)}:`))) {
        await run.fail(choiceIndexKey(year), new Error('Choice index listed no categories; its stored feeds are kept'));
        noted ||= year === currentYear;
      }
      continue;
    }
    kept.push(year);
    for (const link of links) {
      await run.feed(choiceFeedKey(year, link.category), () => fetchChoiceFeed(fetcher, year, link, DISCOVER_OPTIONS.choiceNominees));
    }
    await run.repo.markFeedOk(choiceIndexKey(year), links.length);
  }
  if (kept.length === 0 && !noted) await run.fail(choiceIndexKey(currentYear), new Error('no Choice Awards index found'));
  if (kept.length < DISCOVER_OPTIONS.choiceYearsKept) return;
  const oldestKept = Math.min(...kept);
  await run.repo.deleteFeeds(stored.filter((key) => yearOf(key) < oldestKept));
}
