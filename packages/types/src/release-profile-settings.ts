import { BOOK_REQUEST_MEDIA_KINDS, type BookRequestMediaKind } from "./book-request";

/**
 * How a release profile behaves for a watched book, beside its ordered tiers. Requests never read
 * these: a request grabs by tier and score exactly as before. They are stored and edited with the
 * profile so a watch can act on them; ranks are 1-based, rank 1 being the profile's first tier.
 */
export const RELEASE_ALERT_MODES = ["every", "atOrAbove", "cutoff"] as const;
export type ReleaseAlertMode = (typeof RELEASE_ALERT_MODES)[number];

/** What a watch does when only releases below the cutoff exist. */
export const RELEASE_LOWER_RANK_ACTIONS = ["ignore", "tell", "takeAndWatch"] as const;
export type ReleaseLowerRankAction = (typeof RELEASE_LOWER_RANK_ACTIONS)[number];

export const RELEASE_FOUND_ACTIONS = ["alert", "alertAndDownload"] as const;
export type ReleaseFoundAction = (typeof RELEASE_FOUND_ACTIONS)[number];

export interface ReleaseProfileSettings {
  /** Satisfied at this rank or better. */
  cutoffRank: number;
  alertMode: ReleaseAlertMode;
  /** The rank `atOrAbove` alerts down to. Ignored by the other modes. */
  alertMinRank: number;
  lowerRank: ReleaseLowerRankAction;
  /** Days after release without the wish before the cutoff moves down one rank. Null is off. */
  patienceDays: number | null;
  foundAction: ReleaseFoundAction;
}

export type ReleaseProfileSettingsByMedium = Record<BookRequestMediaKind, ReleaseProfileSettings>;

export const MAX_RELEASE_PATIENCE_DAYS = 730;
export const MAX_RELEASE_BLOCKED_WORDS = 50;
export const MAX_RELEASE_WORD_LENGTH = 60;
/** Narrators, publishers and words one tier condition may list. */
export const MAX_RELEASE_CONDITION_VALUES = 20;

export function defaultReleaseProfileSettings(): ReleaseProfileSettings {
  return { cutoffRank: 1, alertMode: "cutoff", alertMinRank: 1, lowerRank: "ignore", patienceDays: null, foundAction: "alert" };
}

export function defaultReleaseProfileSettingsByMedium(): ReleaseProfileSettingsByMedium {
  return Object.fromEntries(BOOK_REQUEST_MEDIA_KINDS.map((kind) => [kind, defaultReleaseProfileSettings()])) as ReleaseProfileSettingsByMedium;
}

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (values as readonly string[]).includes(value);
}

function rank(value: unknown, fallback: number, maxRank: number): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= maxRank ? value : fallback;
}

/**
 * A stored or submitted value reduced to a valid one, field by field: a bad field falls back to its
 * default rather than discarding the rest. A rank past the profile's last tier is pulled back to it.
 */
export function normalizeReleaseProfileSettings(raw: unknown, tierCount: number): ReleaseProfileSettings {
  const defaults = defaultReleaseProfileSettings();
  const value = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const maxRank = Math.max(1, tierCount);
  const patience = value.patienceDays;
  return {
    cutoffRank: Math.min(rank(value.cutoffRank, defaults.cutoffRank, 1_000), maxRank),
    alertMode: isOneOf(RELEASE_ALERT_MODES, value.alertMode) ? value.alertMode : defaults.alertMode,
    alertMinRank: Math.min(rank(value.alertMinRank, defaults.alertMinRank, 1_000), maxRank),
    lowerRank: isOneOf(RELEASE_LOWER_RANK_ACTIONS, value.lowerRank) ? value.lowerRank : defaults.lowerRank,
    patienceDays:
      typeof patience === "number" && Number.isInteger(patience) && patience >= 1 && patience <= MAX_RELEASE_PATIENCE_DAYS ? patience : null,
    foundAction: isOneOf(RELEASE_FOUND_ACTIONS, value.foundAction) ? value.foundAction : defaults.foundAction,
  };
}

/** Blocked words trimmed, deduplicated without case, bounded in count and length. */
export function normalizeReleaseWords(raw: unknown, max: number = MAX_RELEASE_BLOCKED_WORDS): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const words: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const word = entry.trim().replace(/\s+/g, " ").slice(0, MAX_RELEASE_WORD_LENGTH);
    if (!word || seen.has(word.toLowerCase())) continue;
    seen.add(word.toLowerCase());
    words.push(word);
    if (words.length === max) break;
  }
  return words;
}
