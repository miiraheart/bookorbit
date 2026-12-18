import { DISCOVER_OWNERSHIP } from './discover-holdings';
import type { DiscoverHoldingsRepository } from './discover-holdings.repository';
import { DiscoverChallengeError, hasChallengeMarkers, isStop, type DiscoverFetcher } from './discover-fetcher';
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

/** One work check: a book page for a Goodreads id, an ISBN lookup for an ISBN; the answer is kept either way. */
async function checkKey(fetcher: DiscoverFetcher, store: MatchStore, key: string, now: number): Promise<void> {
  const [kind, value] = key.split(':') as ['gr' | 'isbn', string];
  if (kind === 'gr') {
    await store.saveMatch(key, value, new Date(now), (await bookPage(fetcher, value)).workId);
    return;
  }
  const path = `/book/auto_complete?format=json&q=${value}`;
  const body = await fetcher.page(path);
  const hits = body === null ? [] : parseAutocomplete(body);
  if (body !== null && hits.length === 0 && hasChallengeMarkers(body)) throw new DiscoverChallengeError(path);
  await store.saveMatch(key, hits[0]?.goodreadsId ?? null, new Date(now), hits[0]?.workId ?? null);
}

/** A book Goodreads cannot answer for (a timeout, a 4xx, a redirect off the site) is left for another night; a stop ends the checks. */
async function unlessUnreadable(check: () => Promise<void>): Promise<void> {
  try {
    await check();
  } catch (err) {
    if (isStop(err)) throw err;
  }
}

/**
 * Book checks after a pass, within `budget` requests (retries included, as the fetcher counts them), each answer kept:
 * - ownership first: whether library copies titled like a Discover book are that book, each side's Goodreads
 *   work read once, books on the shelves' first places first, so a copy shows as owned only when the works agree;
 * - then the edition language of books a French prize lists (Goodreads may list a translation, which the French
 *   filter then leaves out).
 * Ownership gets at least `budget - editionChecksPerNight` requests and editions at most `editionChecksPerNight`;
 * whichever queue runs short leaves the rest to the other. Returns the requests spent.
 */
export async function settleOwnership(
  fetcher: DiscoverFetcher,
  holdings: DiscoverHoldingsRepository,
  store: MatchStore,
  now: number,
  budget: number,
): Promise<number> {
  const before = fetcher.requests;
  const used = () => fetcher.requests - before;
  const editions = await holdings.uncheckedPrizeEditions(budget);
  const pairs = await holdings.unsettledPairs(new Date(now - DISCOVER_OWNERSHIP.retryMissAfterMs), budget);
  const keys = [...new Set(pairs.flatMap((pair) => [pair.itemKey, pair.libraryKey]))];
  const known = await store.matches(keys);
  const due = keys.filter((key) => {
    const kept = known.get(key);
    return !kept?.workId && !(kept && now - kept.checkedAt.getTime() < DISCOVER_OWNERSHIP.retryMissAfterMs);
  });
  const editionShare = Math.min(editions.length, DISCOVER_OWNERSHIP.editionChecksPerNight);
  for (const key of due) {
    if (used() >= budget - editionShare) break;
    await unlessUnreadable(() => checkKey(fetcher, store, key, now));
  }
  for (const goodreadsId of editions) {
    if (used() >= budget) break;
    await unlessUnreadable(async () => {
      const facts = await bookPage(fetcher, goodreadsId);
      await holdings.saveEditionLanguage(goodreadsId, facts.language);
      await store.saveMatch(`gr:${goodreadsId}`, goodreadsId, new Date(now), facts.workId);
    });
  }
  return used();
}
