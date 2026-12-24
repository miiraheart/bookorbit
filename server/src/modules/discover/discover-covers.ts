import { createHash } from 'node:crypto';

import { safeCover } from './parsers/goodreads-page-utils';

export const DISCOVER_COVER_ROUTE = '/api/v1/discover/cover';

/** Covers are kept at card size: wide enough for a sharp hero on a phone, small enough to load at once. */
export const DISCOVER_COVERS = {
  width: 480,
  quality: 80,
  failureTtlMs: 6 * 60 * 60 * 1000,
  pruneGraceMs: 24 * 60 * 60 * 1000,
  maxFailuresKept: 5_000,
} as const;

export const coverFileName = (url: string) => `${createHash('sha1').update(url).digest('hex')}.webp`;

/**
 * Where the page loads a remote cover from: BookOrbit's own cached copy, never the remote host. Only covers on
 * the known cover hosts are served this way; anything else shows no cover.
 */
export function localCover(url: string | null | undefined): string | null {
  const safe = safeCover(url);
  return safe ? `${DISCOVER_COVER_ROUTE}?u=${encodeURIComponent(safe)}` : null;
}
