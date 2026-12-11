import { DISCOVER_OWNERSHIP } from './discover-holdings';
import type { DiscoverHoldingsRepository } from './discover-holdings.repository';
import { DiscoverChallengeError, hasChallengeMarkers, type DiscoverFetcher } from './discover-fetcher';
import type { MatchStore } from './discover-title-matcher';
import { parseAutocomplete } from './parsers/goodreads-autocomplete.parser';
import { parseWorkId } from './parsers/goodreads-work.parser';

/**
 * Settles, a few a night, whether library copies titled like a Discover book are that book: each side's
 * Goodreads work is read once (a book page for a Goodreads id, an ISBN lookup for an ISBN) and kept, so the
 * page can show a copy as owned only when the works agree. Returns the checks spent.
 */
export async function settleOwnership(
  fetcher: DiscoverFetcher,
  holdings: DiscoverHoldingsRepository,
  store: MatchStore,
  now: number,
): Promise<number> {
  const budget = DISCOVER_OWNERSHIP.checksPerRun;
  const pairs = await holdings.unsettledPairs(new Date(now - DISCOVER_OWNERSHIP.retryMissAfterMs), budget);
  const keys = [...new Set(pairs.flatMap((pair) => [pair.itemKey, pair.libraryKey]))];
  const known = await store.matches(keys);
  const due = keys.filter((key) => {
    const kept = known.get(key);
    return !kept?.workId && !(kept && now - kept.checkedAt.getTime() < DISCOVER_OWNERSHIP.retryMissAfterMs);
  });
  let spent = 0;
  for (const key of due.slice(0, budget)) {
    spent += 1;
    const [kind, value] = key.split(':') as ['gr' | 'isbn', string];
    if (kind === 'gr') {
      const path = `/book/show/${value}`;
      const html = await fetcher.page(path);
      const workId = html === null ? null : parseWorkId(html);
      if (html !== null && workId === null && hasChallengeMarkers(html)) throw new DiscoverChallengeError(path);
      await store.saveMatch(key, value, new Date(now), workId);
    } else {
      const path = `/book/auto_complete?format=json&q=${value}`;
      const body = await fetcher.page(path);
      const hits = body === null ? [] : parseAutocomplete(body);
      if (body !== null && hits.length === 0 && hasChallengeMarkers(body)) throw new DiscoverChallengeError(path);
      await store.saveMatch(key, hits[0]?.goodreadsId ?? null, new Date(now), hits[0]?.workId ?? null);
    }
  }
  return spent;
}
