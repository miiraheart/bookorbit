import { storyGuideKey } from './pipeline/assemble-step';

/** The name somebody goes by, unless the book only gives it later: then the last one it has given. Null before any. */
export function nameAt(entity: { name: string }, known: readonly string[]): string | null {
  const key = storyGuideKey(entity.name);
  return known.some((name) => storyGuideKey(name) === key) ? entity.name : (known.at(-1) ?? null);
}
