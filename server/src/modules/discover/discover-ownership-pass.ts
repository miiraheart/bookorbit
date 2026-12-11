import { DISCOVER_OWNERSHIP } from './discover-holdings';
import type { DiscoverHoldingsRepository } from './discover-holdings.repository';
import { DiscoverChallengeError, hasChallengeMarkers, type DiscoverFetcher } from './discover-fetcher';
import type { MatchStore } from './discover-title-matcher';
import { parseAutocomplete } from './parsers/goodreads-autocomplete.parser';
import { parseEditionFacts, type EditionFacts } from './parsers/goodreads-work.parser';

async function bookPage(fetcher: DiscoverFetcher, goodreadsId: string): Promise<EditionFacts> {
  const path = `/book/show/${goodreadsId}`;
  const html = await fetcher.page(path);
  const facts = html === null ? { workId: null, language: '' } : parseEditionFacts(html);
  if (html !== null && facts.workId === null && hasChallengeMarkers(html)) throw new DiscoverChallengeError(path);
  return facts;
}

/**
 * Book checks after a pass, within `budget` requests, each answer kept:
 * - first, the edition language of books a French prize lists (Goodreads may list a translation, which the
 *   French filter then leaves out);
 * - then, whether library copies titled like a Discover book are that book: each side's Goodreads work is read
 *   (a book page for a Goodreads id, an ISBN lookup for an ISBN), books on the shelves' first places first,
 *   so a copy shows as owned only when the works agree.
 * Returns the requests spent.
 */
export async function settleOwnership(
  fetcher: DiscoverFetcher,
  holdings: DiscoverHoldingsRepository,
  store: MatchStore,
  now: number,
  budget: number,
): Promise<number> {
  let spent = 0;
  for (const goodreadsId of await holdings.uncheckedPrizeEditions(budget)) {
    spent += 1;
    const facts = await bookPage(fetcher, goodreadsId);
    await holdings.saveEditionLanguage(goodreadsId, facts.language);
    await store.saveMatch(`gr:${goodreadsId}`, goodreadsId, new Date(now), facts.workId);
  }
  if (spent >= budget) return spent;
  const pairs = await holdings.unsettledPairs(new Date(now - DISCOVER_OWNERSHIP.retryMissAfterMs), budget - spent);
  const keys = [...new Set(pairs.flatMap((pair) => [pair.itemKey, pair.libraryKey]))];
  const known = await store.matches(keys);
  const due = keys.filter((key) => {
    const kept = known.get(key);
    return !kept?.workId && !(kept && now - kept.checkedAt.getTime() < DISCOVER_OWNERSHIP.retryMissAfterMs);
  });
  for (const key of due.slice(0, budget - spent)) {
    spent += 1;
    const [kind, value] = key.split(':') as ['gr' | 'isbn', string];
    if (kind === 'gr') {
      await store.saveMatch(key, value, new Date(now), (await bookPage(fetcher, value)).workId);
      continue;
    }
    const path = `/book/auto_complete?format=json&q=${value}`;
    const body = await fetcher.page(path);
    const hits = body === null ? [] : parseAutocomplete(body);
    if (body !== null && hits.length === 0 && hasChallengeMarkers(body)) throw new DiscoverChallengeError(path);
    await store.saveMatch(key, hits[0]?.goodreadsId ?? null, new Date(now), hits[0]?.workId ?? null);
  }
  return spent;
}
