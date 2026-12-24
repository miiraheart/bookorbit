import { DISCOVER_AWARD_REFRESH_MS, DISCOVER_AWARD_RETRY_NIGHTS, type JuriedPrize } from './discover.config';
import { ALL_PRIZES } from './discover-french.config';
import { choiceIndexKey, prizeFeedKey } from './discover-feeds';
import { listCatalogueKey, newFeedKey, popularFeedKey } from './discover-source-feeds';
import { DISCOVER_PERIODIC_NIGHTS, GENRE_SOURCES } from './discover-sources.config';

export interface PlannedFeed {
  feedKey: string;
  lastAttemptAt: Date | null;
  lastError: string | null;
}

/**
 * What a run reads besides the nightly pages (charts, weekly genre pages, dated pages, top lists):
 * the twice-weekly genre pages, and the full award pass or the prizes to retry alone.
 */
export interface NightPlan {
  periodic: boolean;
  awards: 'full' | JuriedPrize[];
}

/** Only a full award pass reads the Choice index, so its newest attempt dates the last full pass. */
const CHOICE_INDEX_RE = /^gr:choice:\d{4}$/;

/** Calendar days between two instants, in the server's time zone, so a pass at 16:00 and one at 03:30 count nights alike. */
export function nightsBetween(from: number, to: number): number {
  const day = (ms: number) => {
    const date = new Date(ms);
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
  };
  return day(to) - day(from);
}

/** `YYYY-MM-DD` in the server's time zone: the night a chart snapshot belongs to. */
export function localDate(ms: number): string {
  const date = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Whether a feed may be read tonight; the admin's source settings, every feed when none are given. */
export type FeedEnabled = (feedKey: string) => boolean;

const EVERY_FEED: FeedEnabled = () => true;

/**
 * `full` when the full award pass is due; otherwise the prizes to retry alone tonight, none once the retry nights are
 * over. Only feeds the settings let it read count: with the Choice awards off the prizes date the last pass, and with
 * every award source off there is no award pass at all.
 */
export function awardPlan(feeds: readonly PlannedFeed[], now: number, enabled: FeedEnabled = EVERY_FEED): 'full' | JuriedPrize[] {
  const prizes = ALL_PRIZES.filter((prize) => enabled(prizeFeedKey(prize)));
  const choiceOn = enabled(choiceIndexKey(0));
  if (!choiceOn && prizes.length === 0) return [];
  const prizeKeys = new Set(prizes.map((prize) => prizeFeedKey(prize)));
  const markers = feeds.filter((feed) => (choiceOn ? CHOICE_INDEX_RE.test(feed.feedKey) : prizeKeys.has(feed.feedKey)));
  const passAt = Math.max(0, ...markers.map((feed) => feed.lastAttemptAt?.getTime() ?? 0));
  if (passAt === 0 || now - passAt > DISCOVER_AWARD_REFRESH_MS) return 'full';
  const nights = nightsBetween(passAt, now);
  if (nights < 1 || nights > DISCOVER_AWARD_RETRY_NIGHTS) return [];
  const byKey = new Map(feeds.map((feed) => [feed.feedKey, feed]));
  return prizes.filter((prize) => {
    const feed = byKey.get(prizeFeedKey(prize));
    return !feed?.lastAttemptAt || feed.lastError !== null || feed.lastAttemptAt.getTime() < passAt;
  });
}

export function periodicFeedKeys(): string[] {
  return GENRE_SOURCES.flatMap((source) => [listCatalogueKey(source.tab), newFeedKey(source.slug), popularFeedKey(source.slug)]);
}

/** The twice-weekly pages are due when any of those the settings allow was never tried, or the oldest try is three nights old. */
export function periodicDue(feeds: readonly PlannedFeed[], now: number, enabled: FeedEnabled = EVERY_FEED): boolean {
  const keys = periodicFeedKeys().filter((key) => enabled(key));
  if (keys.length === 0) return false;
  const byKey = new Map(feeds.map((feed) => [feed.feedKey, feed]));
  const attempts = keys.map((key) => byKey.get(key)?.lastAttemptAt?.getTime() ?? null);
  if (attempts.some((at) => at === null)) return true;
  return nightsBetween(Math.min(...(attempts as number[])), now) >= DISCOVER_PERIODIC_NIGHTS;
}

/**
 * A full run (the admin button) reads everything. A nightly run never stacks the twice-weekly pages
 * on the full award pass: they wait a night, which keeps every night under the request budget.
 */
export function planNight(feeds: readonly PlannedFeed[], now: number, full: boolean, enabled: FeedEnabled = EVERY_FEED): NightPlan {
  if (full) return { periodic: true, awards: 'full' };
  const awards = awardPlan(feeds, now, enabled);
  return { periodic: awards !== 'full' && periodicDue(feeds, now, enabled), awards };
}
