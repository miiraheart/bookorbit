import { sameWorkTitle, workTitleKey } from '../work-match/work-match-keys';

/** A library book of the series, with what can tie it to a volume. */
export interface MemberBook {
  bookId: number;
  title: string | null;
  seriesIndex: number | null;
  isbn13: string | null;
  asin: string | null;
  hardcoverSlug: string | null;
}

export interface MatchVolume {
  id: number;
  position: number | null;
  kind: string;
  title: string;
  isbn13: string | null;
  asin: string | null;
}

export type MatchDecision =
  | { kind: 'link'; volumeId: number; bookId: number; matchedBy: 'isbn13' | 'asin' | 'hardcover' | 'title' | 'position' }
  | { kind: 'queue'; volumeId: number; bookId: number; score: number; reason: string };

/** At or above: linked on its own. Below it, down to the floor: asked of a person. */
export const LINK_THRESHOLD = 0.85;
export const QUEUE_FLOOR = 0.45;

function tokens(value: string | null | undefined): string[] {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 1 && !['the', 'a', 'an', 'le', 'la', 'les', 'of', 'de', 'book', 'novel'].includes(token));
}

/** Share of the shorter title's words found in the other: 1 when one title holds the other. */
export function titleSimilarity(left: string | null, right: string | null): number {
  const a = new Set(tokens(left));
  const b = new Set(tokens(right));
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const token of a) if (b.has(token)) shared += 1;
  return shared / Math.min(a.size, b.size);
}

/**
 * How each unlinked library book of a series meets the volumes, strongest proof first: a shared
 * ISBN or ASIN, Hardcover's own word that the book's edition sits at that position, the same title,
 * or the same position with a title close enough. Anything weaker goes to a person.
 */
export function matchBooks(
  members: MemberBook[],
  volumes: MatchVolume[],
  hardcoverPositions: Map<number, number>,
  linkedBookIds: ReadonlySet<number>,
): MatchDecision[] {
  const decisions: MatchDecision[] = [];
  for (const member of members) {
    if (linkedBookIds.has(member.bookId)) continue;
    const byIsbn = member.isbn13 ? volumes.find((volume) => volume.isbn13 === member.isbn13) : undefined;
    if (byIsbn) {
      decisions.push({ kind: 'link', volumeId: byIsbn.id, bookId: member.bookId, matchedBy: 'isbn13' });
      continue;
    }
    const byAsin = member.asin ? volumes.find((volume) => volume.asin && volume.asin.toUpperCase() === member.asin!.toUpperCase()) : undefined;
    if (byAsin) {
      decisions.push({ kind: 'link', volumeId: byAsin.id, bookId: member.bookId, matchedBy: 'asin' });
      continue;
    }
    const hardcoverPosition = hardcoverPositions.get(member.bookId);
    const atHardcoverPosition =
      hardcoverPosition !== undefined ? volumes.find((volume) => volume.kind !== 'omnibus' && volume.position === hardcoverPosition) : undefined;
    if (atHardcoverPosition) {
      decisions.push({ kind: 'link', volumeId: atHardcoverPosition.id, bookId: member.bookId, matchedBy: 'hardcover' });
      continue;
    }
    const memberKey = workTitleKey(member.title);
    const sameTitle = volumes.find((volume) => sameWorkTitle(memberKey, workTitleKey(volume.title)));
    if (sameTitle) {
      decisions.push({ kind: 'link', volumeId: sameTitle.id, bookId: member.bookId, matchedBy: 'title' });
      continue;
    }

    let best: { volume: MatchVolume; score: number; reason: string } | null = null;
    for (const volume of volumes) {
      const similarity = titleSimilarity(member.title, volume.title);
      const samePosition = member.seriesIndex !== null && volume.position !== null && member.seriesIndex === volume.position;
      const score = samePosition ? 0.5 + similarity / 2 : similarity * 0.8;
      const reason = samePosition
        ? `same position #${volume.position}, title ${Math.round(similarity * 100)}% alike`
        : `title ${Math.round(similarity * 100)}% alike`;
      if (!best || score > best.score) best = { volume, score, reason };
    }
    if (!best || best.score < QUEUE_FLOOR) continue;
    if (best.score >= LINK_THRESHOLD) decisions.push({ kind: 'link', volumeId: best.volume.id, bookId: member.bookId, matchedBy: 'position' });
    else
      decisions.push({
        kind: 'queue',
        volumeId: best.volume.id,
        bookId: member.bookId,
        score: Math.round(best.score * 100) / 100,
        reason: best.reason,
      });
  }
  return decisions;
}

/**
 * The Hardcover series a local one is: the series most of its books' editions belong to, when the
 * names agree; else the search hit with the same name, by the same author when one is known.
 */
export function pickHardcoverSeries(
  localName: string,
  authors: string[],
  memberships: { seriesId: number; seriesName: string }[],
  hits: { id: number; name: string; authorName: string | null }[],
): number | null {
  const votes = new Map<number, { name: string; count: number }>();
  for (const membership of memberships) {
    const entry = votes.get(membership.seriesId) ?? { name: membership.seriesName, count: 0 };
    entry.count += 1;
    votes.set(membership.seriesId, entry);
  }
  const ranked = [...votes.entries()].sort((a, b) => b[1].count - a[1].count);
  const named = ranked.find(([, entry]) => titleSimilarity(entry.name, localName) >= 0.6);
  if (named) return named[0];

  const fullNames = new Set(authors.map((author) => tokens(author).join(' ')).filter(Boolean));
  const surnames = new Set(authors.map((author) => tokens(author).at(-1)).filter((value): value is string => !!value));
  const exact = hits.filter((hit) => titleSimilarity(hit.name, localName) >= 0.99 && tokens(hit.name).length === tokens(localName).length);
  const byName = exact.find((hit) => hit.authorName && fullNames.has(tokens(hit.authorName).join(' ')));
  if (byName) return byName.id;
  const bySurname = exact.filter((hit) => hit.authorName && surnames.has(tokens(hit.authorName).at(-1) ?? ''));
  if (bySurname.length === 1) return bySurname[0]!.id;
  return surnames.size === 0 && exact.length === 1 ? exact[0]!.id : null;
}
