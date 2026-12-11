import {
  GRAPHIC_AUDIO_PUBLISHER,
  isGraphicAudioPublisher,
  releaseProductionOf,
  splitPersonNames,
  textNamesDramatization,
  type ReleaseAudioInfo,
  type ReleaseProduction,
} from '@bookorbit/types';

import type { ReleaseCandidate } from './indexer-adapter';

/** The edition facts a release row carries, from the source where it states them, else from its name. */
export interface ReleaseEdition {
  narrators: string[];
  dramatized: boolean;
  publisher: string | null;
  production: ReleaseProduction | null;
  tags: string[];
  audio: ReleaseAudioInfo | null;
}

const MAX_TITLE_NARRATORS = 10;
const MAX_TAGS = 30;
const MAX_TAG_LENGTH = 100;

/**
 * "read by Rob Inglis", "Narrated by Kate Reading and Michael Kramer", up to whatever ends the credit:
 * a bracket, a dash, a format, a bitrate or "(un)abridged".
 */
const NARRATOR_CREDIT =
  /\b(?:read|narrated|performed)\s+by\s+(.+?)(?=\s*(?:[[\](){}|]|\s-\s|$|\b(?:un)?abridged\b|\b(?:mp3|m4b|m4a|aac|flac|ogg|opus|wma)\b|\b\d{2,3}\s*k))/i;

/** "64 Kbps", "128kbps", "96 kb/s". Bounded to what an audiobook is actually encoded at. */
const BITRATE = /\b(\d{2,3})\s*k(?:bps|b\/s|bit(?:\/s)?)\b/i;

/**
 * Every source gets the same reading of its release name, so a Prowlarr row, an AudiobookBay post and
 * a plugin that states nothing are tiered on the same facts. What a source states always wins.
 *
 * Nothing here feeds the score: abridgement, the one edition fact that is scored, stays with
 * `releaseIsAbridged`, so the numbers an approver has seen do not move.
 */
export function readReleaseEdition(candidate: ReleaseCandidate): ReleaseEdition {
  const narrators = candidate.narrators?.length ? candidate.narrators : narratorsInTitle(candidate.title);
  const tags = (candidate.tags ?? []).slice(0, MAX_TAGS);
  const named = textNamesGraphicAudio(candidate.title, candidate.bookTitle, ...tags);
  const publisher = candidate.publisher ?? (named ? GRAPHIC_AUDIO_PUBLISHER : null);
  const dramatized =
    candidate.dramatized === true || isGraphicAudioPublisher(publisher) || textNamesDramatization(candidate.title, candidate.bookTitle, ...tags);
  return {
    narrators,
    dramatized,
    publisher,
    production: releaseProductionOf({ dramatized, narrators, publisher }),
    tags,
    audio: candidate.audio ?? audioFromTitle(candidate.title),
  };
}

export function narratorsInTitle(title: string): string[] {
  const credit = NARRATOR_CREDIT.exec(title)?.[1]?.trim();
  if (!credit) return [];
  return splitPersonNames(credit).slice(0, MAX_TITLE_NARRATORS);
}

function audioFromTitle(title: string): ReleaseAudioInfo | null {
  const kbps = Number(BITRATE.exec(title)?.[1]);
  if (!Number.isFinite(kbps) || kbps < 8 || kbps > 512) return null;
  return { bitrateKbps: kbps, bitrateMode: null, channels: null, samplingRateHz: null, durationSeconds: null, chapterCount: null };
}

function textNamesGraphicAudio(...texts: ReadonlyArray<string | undefined>): boolean {
  return texts.some((text) => isGraphicAudioPublisher(text));
}

/** Tags a source sent, each a short readable string, kept once. */
export function sanitizeTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const tag = entry.trim().slice(0, MAX_TAG_LENGTH);
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    tags.push(tag);
    if (tags.length === MAX_TAGS) break;
  }
  return tags;
}
