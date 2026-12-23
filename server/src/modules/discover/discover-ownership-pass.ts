import { DISCOVER_OWNERSHIP } from './discover-holdings';
import type { DiscoverHoldingsRepository, OwnershipPair } from './discover-holdings.repository';
import { DiscoverChallengeError, hasChallengeMarkers, isStop, type DiscoverFetcher } from './discover-fetcher';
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
  if (body !== null && hits.length === 0 && !isEmptyList(body)) throw new Error(`not an autocomplete answer: ${path}`);
  return hits;
}

function isEmptyList(body: string): boolean {
  try {
    const parsed: unknown = JSON.parse(body);
    return Array.isArray(parsed) && parsed.length === 0;
  } catch {
    return false;
  }
}

/**
 * A Goodreads read for one book; null when Goodreads cannot answer for it (a timeout, a 4xx, a redirect off the
 * site), so the book waits for another night. A stop ends the checks. Only the read is covered: a failed write of
 * the answer reaches the caller.
 */
async function readable<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (err) {
    if (isStop(err)) throw err;
    return null;
  }
}

/** What one night of checks shares: the answers already received, by query, the works found, and the keys asked. */
interface Night {
  fetcher: DiscoverFetcher;
  store: MatchStore;
  now: number;
  answers: Map<string, AutocompleteBook[] | null>;
  found: Set<string>;
  asked: Set<string>;
}

/** One question to autocomplete per night: a second key asking the same thing reuses the answer, or the failure. */
async function ask(night: Night, query: string): Promise<AutocompleteBook[] | null> {
  if (!night.answers.has(query)) night.answers.set(query, await readable(() => autocomplete(night.fetcher, query)));
  return night.answers.get(query)!;
}

/**
 * The autocomplete question for one key: an ISBN as such; a Goodreads id through its title and the first author of
 * its own side (the Discover book's for the Discover side, the copy's for the library side), as the title matcher asks.
 */
function queryFor(key: string, pair: OwnershipPair): string {
  if (key.startsWith('isbn:')) return key.slice('isbn:'.length);
  const author = key === pair.itemKey ? pair.author : pair.copyAuthor;
  return [pair.title, author].filter(Boolean).join(' ');
}

/**
 * One work check, from Goodreads' autocomplete, never a book page. An ISBN keeps its first hit. A title search keeps
 * each hit's own id with its own work, so a book of the same title by someone else only settles its own id and never
 * lends its work to the id asked about. A Goodreads id no answer of the night holds is kept as a miss once the night's
 * searches are done (`saveMisses`), so a later search that returns it still wins; an unanswered search keeps nothing.
 */
async function checkKey(night: Night, key: string, pair: OwnershipPair): Promise<void> {
  const hits = await ask(night, queryFor(key, pair));
  if (hits === null) return;
  const at = new Date(night.now);
  if (key.startsWith('isbn:')) {
    night.found.add(key);
    await night.store.saveMatch(key, hits[0]?.goodreadsId ?? null, at, hits[0]?.workId ?? null);
    return;
  }
  night.asked.add(key);
  for (const hit of hits) {
    const hitKey = `gr:${hit.goodreadsId}`;
    if (!hit.workId || night.found.has(hitKey)) continue;
    night.found.add(hitKey);
    await night.store.saveMatch(hitKey, hit.goodreadsId, at, hit.workId);
  }
}

async function saveMisses(night: Night): Promise<void> {
  const at = new Date(night.now);
  for (const key of night.asked) if (!night.found.has(key)) await night.store.saveMatch(key, key.slice('gr:'.length), at, null);
}

/**
 * Book checks after a pass, within `budget` requests (retries included, as the fetcher counts them), each answer kept:
 * - ownership first: whether library copies titled like a Discover book are that book, each side's Goodreads
 *   work read once from autocomplete (by ISBN, or by title and author for a Goodreads id), books on the shelves'
 *   first places first, so a copy shows as owned only when the works agree;
 * - then the edition language of books a French prize lists (Goodreads may list a translation, which the French
 *   filter then leaves out): the one check that needs a book page.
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
  const pairOf = new Map<string, OwnershipPair>();
  for (const pair of pairs) {
    if (!pairOf.has(pair.itemKey)) pairOf.set(pair.itemKey, pair);
    if (!pairOf.has(pair.libraryKey)) pairOf.set(pair.libraryKey, pair);
  }
  const keys = [...pairOf.keys()];
  const known = await store.matches(keys);
  const due = keys.filter((key) => {
    const kept = known.get(key);
    return !kept?.workId && !(kept && now - kept.checkedAt.getTime() < DISCOVER_OWNERSHIP.retryMissAfterMs);
  });
  const editionShare = Math.min(editions.length, DISCOVER_OWNERSHIP.editionChecksPerNight);
  const night: Night = { fetcher, store, now, answers: new Map(), found: new Set(), asked: new Set() };
  for (const key of due) {
    if (used() >= budget - editionShare) break;
    if (night.found.has(key)) continue;
    await checkKey(night, key, pairOf.get(key)!);
  }
  await saveMisses(night);
  for (const goodreadsId of editions) {
    if (used() >= budget) break;
    const facts = await readable(() => bookPage(fetcher, goodreadsId));
    if (!facts) continue;
    await holdings.saveEditionLanguage(goodreadsId, facts.language);
    await store.saveMatch(`gr:${goodreadsId}`, goodreadsId, new Date(now), facts.workId);
  }
  return used();
}
