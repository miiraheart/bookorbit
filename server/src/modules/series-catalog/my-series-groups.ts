import type { SeriesFormatChip, SeriesReadState, SeriesVolumeRow } from '@bookorbit/types';

const CHIP_RANK: Record<SeriesFormatChip['state'], number> = {
  owned: 7,
  covered: 6,
  downloading: 5,
  requested: 4,
  watching: 3,
  out: 2,
  dated: 1,
  announced: 0,
};
const READ_RANK: Record<SeriesReadState, number> = { read: 2, reading: 1, unread: 0 };

function better<T>(a: T, b: T, rank: (value: T) => number): T {
  return rank(b) > rank(a) ? b : a;
}

/**
 * Two library series that are one Hardcover series: one list of volumes, each volume as the better
 * of the two (read over reading over unread, owned over requested over out), with both sets of copies.
 */
export function mergeVolumeRows(lists: SeriesVolumeRow[][]): SeriesVolumeRow[] {
  const merged = new Map<string, SeriesVolumeRow>();
  for (const rows of lists) {
    for (const row of rows) {
      const key = row.hardcoverBookId !== null ? `hc:${row.hardcoverBookId}` : `at:${row.position ?? ''}:${row.title.toLowerCase()}`;
      const held = merged.get(key);
      if (!held) {
        merged.set(key, row);
        continue;
      }
      const readFrom = better(held, row, (entry) => READ_RANK[entry.read]);
      merged.set(key, {
        ...held,
        read: readFrom.read,
        readSource: readFrom.readSource,
        ebook: better(held.ebook, row.ebook, (chip) => CHIP_RANK[chip.state]),
        audiobook: better(held.audiobook, row.audiobook, (chip) => CHIP_RANK[chip.state]),
        readAlong: held.readAlong || row.readAlong,
        bookIds: [...new Set([...held.bookIds, ...row.bookIds])],
        watchId: held.watchId ?? row.watchId,
      });
    }
  }
  return [...merged.values()].sort((a, b) => (a.position ?? 1e9) - (b.position ?? 1e9));
}

const NOT_A_PERSON = /\b(llc|inc|ltd|gmbh|audio|publishing|publishers?|productions?|studios?|media|press|books)\b/i;

/** "Simenon, Georges" reads as "Georges Simenon". */
function firstLast(name: string): string {
  const parts = name.split(',').map((part) => part.trim());
  return parts.length === 2 && parts[0] && parts[1] ? `${parts[1]} ${parts[0]}` : name.trim();
}

/** Library author names cleaned for display: companies and imprints out, "Last, First" folded into "First Last", each once. */
export function cleanAuthors(names: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of names) {
    if (!raw.trim() || NOT_A_PERSON.test(raw)) continue;
    const name = firstLast(raw);
    const key = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

/** The authors a series shows: Hardcover's own list when it is linked, else the library's, cleaned. */
export function seriesAuthors(catalogAuthors: string[], libraryAuthors: string[]): string[] {
  return catalogAuthors.length > 0 ? catalogAuthors : cleanAuthors(libraryAuthors).slice(0, 3);
}
