import { chapterIndexFromSpineStep, parseCfi } from '../position-converter/cfi.utils';

/** The spine index a CFI points into, which is the story guide's section number `s`; null when it cannot say. */
export function spineIndexOfCfi(cfi: string): number | null {
  return chapterIndexFromSpineStep(parseCfi(cfi)?.spineStep ?? null);
}

/**
 * The last story section finished by somebody at spine index `at`, or -1 before the end of the first.
 * A place past the last story section is back matter: every story section counts as finished, and
 * the book itself is not, so nothing past the story opens.
 */
export function finishedAt(at: number, story: readonly number[]): number {
  let finished = -1;
  for (const s of story) {
    if (s < at) finished = s;
  }
  return finished;
}
