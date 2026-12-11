import type { WatchTrackState } from '@bookorbit/types';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** What the metadata says about a format: no date, a date to come, or out. */
export function stateFromDate(releaseDate: string | null, today: string): Extract<WatchTrackState, 'announced' | 'dated' | 'released'> {
  if (!releaseDate) return 'announced';
  return releaseDate > today ? 'dated' : 'released';
}

/** A date moved by more than a day is news; the first date ever set is news too. */
export function dateChanged(previous: string | null, next: string | null): boolean {
  if (!next) return false;
  if (!previous) return true;
  return Math.abs(Date.parse(next) - Date.parse(previous)) > DAY;
}

/**
 * When to look at the sources again: every 6 hours for the first two weeks after release, daily
 * to day 60, weekly after. A dated book is first looked for two days early,
 * since uploads sometimes come before the date.
 */
export function nextSearchAt(releaseDate: string | null, now: Date): Date {
  if (releaseDate) {
    const release = Date.parse(`${releaseDate}T00:00:00Z`);
    const early = release - 2 * DAY;
    if (now.getTime() < early) return new Date(early);
    const age = now.getTime() - release;
    if (age < 14 * DAY) return new Date(now.getTime() + 6 * HOUR);
    if (age < 60 * DAY) return new Date(now.getTime() + DAY);
  }
  return new Date(now.getTime() + 7 * DAY);
}

export interface FoundRelease {
  key: string;
  title: string;
  tier: number | null;
  score: number;
}

/**
 * What a search found for a track: the releases good enough to be the book (score at or above the
 * auto-grab bar), and whether any reaches the wish (a tier at or above the cutoff; any tier when
 * the follow names no cutoff, any release at all when no profile is set).
 */
export function judgeReleases(
  releases: FoundRelease[],
  cutoffTier: number | null,
  minScore: number,
  profileTiers: number,
): { matching: FoundRelease[]; wish: FoundRelease | null; below: FoundRelease | null } {
  const matching = releases.filter((release) => release.score >= minScore);
  const meets = (release: FoundRelease) => {
    if (profileTiers === 0) return true;
    if (release.tier === null) return false;
    return cutoffTier === null || release.tier <= cutoffTier;
  };
  const ranked = [...matching].sort((a, b) => (a.tier ?? 1e9) - (b.tier ?? 1e9) || b.score - a.score);
  return { matching, wish: ranked.find(meets) ?? null, below: ranked.find((release) => !meets(release)) ?? null };
}

/** A copy on the shelf is below the wish when a profile and a cutoff are set and it ranks worse, or fits no tier. */
export function ownedBelowWish(rank: number | null, cutoffTier: number | null, profileTiers: number): boolean {
  if (profileTiers === 0 || cutoffTier === null) return false;
  return rank === null || rank > cutoffTier;
}

/** Tiers compared (0 is the best), no tier being the worst. */
export function betterRank(candidate: number | null, current: number | null): boolean {
  if (candidate === null) return false;
  return current === null || candidate < current;
}

/** The best release at a tier better than the copy on the shelf, or null. */
export function upgradeFor(releases: FoundRelease[], ownedRank: number | null, minScore: number): FoundRelease | null {
  const better = releases.filter((release) => release.score >= minScore && betterRank(release.tier, ownedRank));
  return better.sort((a, b) => a.tier! - b.tier! || b.score - a.score)[0] ?? null;
}

/**
 * Patience: once a book has been out the set number of days without the wish, the next tier down
 * is accepted too, and again after each further stretch of the same length. Returns the new
 * cutoff, or null when nothing moves.
 */
export function patienceCutoff(input: {
  patienceDays: number | null;
  releaseDate: string | null;
  today: string;
  cutoffTier: number | null;
  steps: number;
  profileTiers: number;
}): number | null {
  const { patienceDays, releaseDate, today, cutoffTier, steps, profileTiers } = input;
  if (!patienceDays || !releaseDate || cutoffTier === null || cutoffTier >= profileTiers - 1) return null;
  const due = Date.parse(`${releaseDate}T00:00:00Z`) + patienceDays * (steps + 1) * DAY;
  return Date.parse(`${today}T00:00:00Z`) >= due ? cutoffTier + 1 : null;
}
