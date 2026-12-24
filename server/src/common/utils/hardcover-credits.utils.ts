/** One credit on a Hardcover book; no role named means its author. */
export interface HardcoverContributor {
  contribution: string | null;
  author: { id: number; name: string } | null;
}

export function isMainRole(role: string | null | undefined): boolean {
  return !role || role === 'Author';
}

/** The people who wrote the book, without its narrators, translators and editors. */
export function mainAuthors(contributors: readonly HardcoverContributor[]): string[] {
  return [...new Set(contributors.flatMap((entry) => (entry.author && isMainRole(entry.contribution) ? [entry.author.name] : [])))];
}
