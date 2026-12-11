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
