import { AI_EFFORTS, type AiEffort } from '@bookorbit/types';

export interface FittedEffort {
  /** The level to send; undefined sends none. */
  effort: AiEffort | undefined;
  /** True when the model lists the level, so a provider that filters on parameters can be sent it safely. */
  listed: boolean;
}

const rank = (level: AiEffort) => AI_EFFORTS.indexOf(level);

/**
 * A feature's level fitted to the levels a model lists: the highest listed level at or below the
 * one asked, else the lowest listed level above it. `none` is only kept when it was asked, so a
 * model without the asked level does not lose its thinking altogether. Levels unknown (null) send
 * the asked level as it is.
 */
export function fitEffort(asked: AiEffort, levels: readonly AiEffort[] | null): FittedEffort {
  if (levels === null) return { effort: asked, listed: false };
  if (levels.length === 0) return { effort: undefined, listed: false };
  const sorted = [...levels].sort((a, b) => rank(a) - rank(b));
  const usable = asked === 'none' ? sorted : sorted.filter((level) => level !== 'none');
  const below = usable.filter((level) => rank(level) <= rank(asked));
  const effort = below.length > 0 ? below[below.length - 1]! : usable.find((level) => rank(level) > rank(asked));
  return effort ? { effort, listed: true } : { effort: undefined, listed: false };
}

/** The next level below `current` that the model lists, `none` included; null at the bottom or when the levels are unknown. */
export function lowerEffort(current: AiEffort, levels: readonly AiEffort[] | null): AiEffort | null {
  if (!levels) return null;
  const lower = levels.filter((level) => rank(level) < rank(current)).sort((a, b) => rank(a) - rank(b));
  return lower.length > 0 ? lower[lower.length - 1]! : null;
}
