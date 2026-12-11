import { BadRequestException } from '@nestjs/common';
import {
  BOOK_REQUEST_MEDIA_KINDS,
  BOOK_REQUEST_RELEASE_BLOCKED_WORDS_KEY,
  bookRequestReleaseProfileKey,
  bookRequestReleaseProfileSettingsKey,
  emptyReleaseProfiles,
  MAX_RELEASE_CONDITION_VALUES,
  MAX_RELEASE_TIER_NAME_LENGTH,
  MAX_RELEASE_TIERS,
  normalizeReleaseProfileSettings,
  normalizeReleaseWords,
  RELEASE_PRODUCTION_WISHES,
} from '@bookorbit/types';
import type {
  BookRequestAutomationSettings,
  BookRequestMediaKind,
  ReleaseProfiles,
  ReleaseProfileSettings,
  ReleaseProfileSettingsByMedium,
  ReleaseTier,
  ReleaseTierConditions,
} from '@bookorbit/types';

/** The release profile rows of the automation settings: tier lists, their watch settings, blocked words. */
export function parseProfileFields(
  values: Map<string, string>,
): Pick<BookRequestAutomationSettings, 'profiles' | 'profileSettings' | 'blockedWords'> {
  const profiles = parseProfiles(values);
  const profileSettings = Object.fromEntries(
    BOOK_REQUEST_MEDIA_KINDS.map((kind) => [
      kind,
      normalizeReleaseProfileSettings(parseJson(values.get(bookRequestReleaseProfileSettingsKey(kind))), profiles[kind].length),
    ]),
  ) as ReleaseProfileSettingsByMedium;
  return { profiles, profileSettings, blockedWords: normalizeReleaseWords(parseJson(values.get(BOOK_REQUEST_RELEASE_BLOCKED_WORDS_KEY))) };
}

function parseJson(raw: string | undefined): unknown {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/**
 * Refused rather than clamped when sent: a cutoff past the last tier names a rank the profile does
 * not have, and storing a quietly different one would act on a wish nobody made.
 */
export function checkProfileSettings(mediaKind: BookRequestMediaKind, settings: ReleaseProfileSettings, tierCount: number): ReleaseProfileSettings {
  const maxRank = Math.max(1, tierCount);
  for (const [label, value] of [
    ['cutoff rank', settings.cutoffRank],
    ['alert rank', settings.alertMinRank],
  ] as const) {
    if (value !== undefined && (!Number.isInteger(value) || value < 1 || value > maxRank)) {
      throw new BadRequestException(`The ${mediaKind} ${label} must be between 1 and ${maxRank}, the number of tiers`);
    }
  }
  return normalizeReleaseProfileSettings(settings, tierCount);
}

function parseProfiles(values: Map<string, string>): ReleaseProfiles {
  const profiles = emptyReleaseProfiles();
  for (const mediaKind of BOOK_REQUEST_MEDIA_KINDS) {
    const raw = values.get(bookRequestReleaseProfileKey(mediaKind));
    if (!raw) continue;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) profiles[mediaKind] = checkTiers(mediaKind, parsed as ReleaseTier[]);
    } catch {
      // Left empty on purpose; see above.
    }
  }
  return profiles;
}

/**
 * Refused at the form rather than stored: a tier with no id cannot survive a reorder, and two
 * tiers sharing one id make "which tier matched" unanswerable on the release row.
 */
export function checkTiers(mediaKind: BookRequestMediaKind, tiers: readonly ReleaseTier[]): ReleaseTier[] {
  if (!Array.isArray(tiers)) throw new BadRequestException(`The ${mediaKind} profile must be a list of tiers`);
  if (tiers.length > MAX_RELEASE_TIERS) {
    throw new BadRequestException(`A profile may hold at most ${MAX_RELEASE_TIERS} tiers`);
  }

  const seen = new Set<string>();
  return tiers.map((tier) => {
    const id = typeof tier?.id === 'string' ? tier.id.trim() : '';
    const name = typeof tier?.name === 'string' ? tier.name.trim() : '';
    if (!id) throw new BadRequestException('Every tier needs an id');
    if (seen.has(id)) throw new BadRequestException('Two tiers share the same id');
    seen.add(id);
    if (!name) throw new BadRequestException('Every tier needs a name');
    if (name.length > MAX_RELEASE_TIER_NAME_LENGTH) {
      throw new BadRequestException(`A tier name may be at most ${MAX_RELEASE_TIER_NAME_LENGTH} characters`);
    }
    return { id, name, conditions: withEditionConditions(tier.conditions ?? {}) };
  });
}

/**
 * The edition conditions reduced to what the matcher reads: lists trimmed and bounded, an unknown
 * production dropped. The older conditions are passed through untouched, as they always were, so a
 * stored profile reads back exactly as it was written.
 */
function withEditionConditions(conditions: ReleaseTierConditions): ReleaseTierConditions {
  const next: ReleaseTierConditions = { ...conditions };
  for (const key of ['narrators', 'excludeNarrators', 'publishers', 'mustContain', 'mustNotContain'] as const) {
    if (next[key] === undefined) continue;
    const list = normalizeReleaseWords(next[key], MAX_RELEASE_CONDITION_VALUES);
    if (list.length > 0) next[key] = list;
    else delete next[key];
  }
  if (next.production !== undefined && !(RELEASE_PRODUCTION_WISHES as readonly string[]).includes(next.production)) delete next.production;
  if (next.unabridgedOnly !== undefined && next.unabridgedOnly !== true) delete next.unabridgedOnly;
  return next;
}
