import { matchOwnedWorks, sameAuthor, workIdentities, type LocalAuthorBook } from './author-works-match';
import type { HardcoverContributor } from '../../common/utils/hardcover-credits.utils';
import type { HardcoverAuthorBook, HardcoverAuthorCandidate } from './hardcover-author.client';

export function candidateBooks(candidate: HardcoverAuthorCandidate): HardcoverAuthorBook[] {
  return [...candidate.works, ...candidate.more].flatMap((entry) => (entry.book ? [entry.book] : []));
}

/**
 * The Hardcover author credited on books this user owns: the id seen most often under one of the
 * local spellings. Two ids seen equally often is no answer.
 */
export function pickContributor(contributors: readonly HardcoverContributor[], localNames: readonly string[]): number | null {
  const seen = new Map<number, number>();
  for (const { author } of contributors) {
    if (!author || !localNames.some((name) => sameAuthor(name, author.name))) continue;
    seen.set(author.id, (seen.get(author.id) ?? 0) + 1);
  }
  const ranked = [...seen].sort((a, b) => b[1] - a[1]);
  if (ranked.length === 0 || (ranked.length > 1 && ranked[0][1] === ranked[1][1])) return null;
  return ranked[0][0];
}

/**
 * Among records sharing the author's name, the one whose works include the most books this user
 * owns by that author. None matching, or two matching equally, is no answer: a namesake's books
 * must never be offered.
 */
export function pickCandidate(candidates: readonly HardcoverAuthorCandidate[], books: readonly LocalAuthorBook[]): HardcoverAuthorCandidate | null {
  const scored = candidates
    .map((candidate) => {
      const { unmatched } = matchOwnedWorks(workIdentities(candidateBooks(candidate), candidate.aliases), books);
      return { candidate, score: books.length - unmatched.length };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);
  if (scored.length === 0 || (scored.length > 1 && scored[0].score === scored[1].score)) return null;
  return scored[0].candidate;
}
