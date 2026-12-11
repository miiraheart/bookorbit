import { DISCOVER_OWNERSHIP } from './discover-holdings';
import type { DiscoverHoldingsRepository, OwnershipPair } from './discover-holdings.repository';
import { DiscoverChallengeError, hasChallengeMarkers, type DiscoverFetcher } from './discover-fetcher';
import type { MatchStore } from './discover-title-matcher';
import { parseAutocomplete, type AutocompleteBook } from './parsers/goodreads-autocomplete.parser';
import { parseEditionFacts, type EditionFacts } from './parsers/goodreads-work.parser';

async function bookPage(fetcher: DiscoverFetcher, goodreadsId: string): Promise<EditionFacts> {
  const path = `/book/show/${goodreadsId}`;
  const html = await fetcher.page(path);
  const facts = html === null ? { workId: null, language: '' } : parseEditionFacts(html);
  if (html !== null && facts.workId === null && hasChallengeMarkers(html)) throw new DiscoverChallengeError(path);
  return facts;
}

async function autocomplete(fetcher: DiscoverFetcher, query: string): Promise<AutocompleteBook[]> {
  const path = `/book/auto_complete?format=json&q=${encodeURIComponent(query)}`;
  const body = await fetcher.page(path);
  const hits = body === null ? [] : parseAutocomplete(body);
  if (body !== null && hits.length === 0 && hasChallengeMarkers(body)) throw new DiscoverChallengeError(path);
  return hits;
}

/**
 * One work check, from Goodreads' autocomplete, never a book page: an ISBN is looked up as such; a Goodreads id
 * through its title, whose hits carry each edition's work (every hit's work is kept, so later checks are free).
 * An id the hits do not hold is kept as a miss and asked again after a while.
 */
async function checkKey(fetcher: DiscoverFetcher, store: MatchStore, key: string, title: string, now: number, settled: Set<string>): Promise<void> {
  const [kind, value] = key.split(':') as ['gr' | 'isbn', string];
  if (kind === 'isbn') {
    const hits = await autocomplete(fetcher, value);
    await store.saveMatch(key, hits[0]?.goodreadsId ?? null, new Date(now), hits[0]?.workId ?? null);
    return;
  }
  const hits = await autocomplete(fetcher, title);
  for (const hit of hits) {
    if (!hit.workId || settled.has(`gr:${hit.goodreadsId}`)) continue;
    settled.add(`gr:${hit.goodreadsId}`);
    await store.saveMatch(`gr:${hit.goodreadsId}`, hit.goodreadsId, new Date(now), hit.workId);
  }
  if (!settled.has(key)) await store.saveMatch(key, value, new Date(now), null);
}

/**
 * Book checks, within `budget` requests, each answer kept:
 * - ownership first: whether library copies titled like a Discover book are that book, each side's Goodreads
 *   work read once from autocomplete, books on the shelves' first places first, so a copy shows as owned only when
 *   the works agree;
 * - then the edition language of books a French prize lists (Goodreads may list a translation, which the French
 *   filter then leaves out): the one check that needs a book page.
 * Ownership gets at least `budget - editionChecksPerNight` checks and editions at most `editionChecksPerNight`;
 * whichever queue runs short leaves the rest to the other. Returns the requests spent.
 */
export async function settleOwnership(
  fetcher: DiscoverFetcher,
  holdings: DiscoverHoldingsRepository,
  store: MatchStore,
  now: number,
  budget: number,
): Promise<number> {
  const editions = await holdings.uncheckedPrizeEditions(budget);
  const pairs = await holdings.unsettledPairs(new Date(now - DISCOVER_OWNERSHIP.retryMissAfterMs), budget);
  const titles = new Map(pairs.flatMap((pair: OwnershipPair) => [[pair.itemKey, pair.title] as const, [pair.libraryKey, pair.title] as const]));
  const keys = [...titles.keys()];
  const known = await store.matches(keys);
  const due = keys.filter((key) => {
    const kept = known.get(key);
    return !kept?.workId && !(kept && now - kept.checkedAt.getTime() < DISCOVER_OWNERSHIP.retryMissAfterMs);
  });
  const editionShare = Math.min(editions.length, DISCOVER_OWNERSHIP.editionChecksPerNight);
  const settled = new Set<string>();
  let spent = 0;
  for (const key of due) {
    if (spent >= budget - editionShare) break;
    if (settled.has(key)) continue;
    await checkKey(fetcher, store, key, titles.get(key)!, now, settled);
    spent += 1;
  }
  const editionChecks = editions.slice(0, budget - spent);
  for (const goodreadsId of editionChecks) {
    const facts = await bookPage(fetcher, goodreadsId);
    await holdings.saveEditionLanguage(goodreadsId, facts.language);
    await store.saveMatch(`gr:${goodreadsId}`, goodreadsId, new Date(now), facts.workId);
  }
  return spent + editionChecks.length;
}
