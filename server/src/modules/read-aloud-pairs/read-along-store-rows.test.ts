import { emptyReadAlongPairsStore, type ReadAlongPairEntry } from './read-aloud-pairs-store';
import { diffReadAlongStores, storeFromRows, type ReadAlongPairRow } from './read-along-store-rows';

const AT = new Date('2026-12-01T10:00:00.000Z');

function row(audiobookBookId: number, ebookBookId: number, extra: Partial<ReadAlongPairRow> = {}): ReadAlongPairRow {
  return {
    audiobookBookId,
    ebookBookId,
    ebookFileId: ebookBookId + 1000,
    ebookFileHash: `h${ebookBookId}`,
    language: null,
    source: 'manual',
    pairedBy: 7,
    pairedAt: AT,
    ...extra,
  };
}

function entry(ebookBookId: number, extra: Partial<ReadAlongPairEntry> = {}): ReadAlongPairEntry {
  return {
    ebookBookId,
    ebookFileId: ebookBookId + 1000,
    fileHash: `h${ebookBookId}`,
    pairedAt: AT.toISOString(),
    pairedBy: 7,
    source: 'manual',
    language: null,
    ...extra,
  };
}

describe('storeFromRows', () => {
  it('reads the tables back into the shape every caller already uses', () => {
    const store = storeFromRows(
      [row(1, 11), row(2, 12, { source: 'accepted', language: 'fr', pairedBy: null, ebookFileHash: null })],
      [
        { audiobookBookId: 1, ebookBookId: 21 },
        { audiobookBookId: 1, ebookBookId: 22 },
      ],
      [{ audiobookBookId: 3, ebookBookId: 31 }],
    );
    expect(store).toEqual({
      version: 1,
      pairs: { 1: entry(11), 2: entry(12, { source: 'accepted', language: 'fr', pairedBy: null, fileHash: null }) },
      dismissed: { 1: [21, 22] },
      suggested: { 3: [31] },
    });
  });
});

describe('diffReadAlongStores', () => {
  it('writes only what changed, row by row', () => {
    const before = storeFromRows(
      [row(1, 11), row(2, 12), row(3, 13)],
      [{ audiobookBookId: 1, ebookBookId: 21 }],
      [{ audiobookBookId: 4, ebookBookId: 41 }],
    );
    const after = structuredClone(before);
    after.pairs['2'] = entry(99);
    delete after.pairs['3'];
    after.pairs['5'] = entry(15);
    after.dismissed['1'] = [21, 23];
    after.dismissed['2'] = [12];
    delete after.suggested['4'];
    after.suggested['6'] = [61];

    expect(diffReadAlongStores(before, after)).toEqual({
      upsertPairs: [
        { audiobookBookId: 2, ...pairColumns(entry(99)) },
        { audiobookBookId: 5, ...pairColumns(entry(15)) },
      ],
      deletePairs: [3],
      addDismissals: [
        { audiobookBookId: 1, ebookBookId: 23 },
        { audiobookBookId: 2, ebookBookId: 12 },
      ],
      removeDismissals: [],
      addSuggestions: [{ audiobookBookId: 6, ebookBookId: 61 }],
      removeSuggestions: [{ audiobookBookId: 4, ebookBookId: 41 }],
    });
  });

  it('has nothing to write when nothing changed', () => {
    const store = storeFromRows([row(1, 11)], [{ audiobookBookId: 1, ebookBookId: 21 }], []);
    expect(diffReadAlongStores(store, structuredClone(store))).toEqual({
      upsertPairs: [],
      deletePairs: [],
      addDismissals: [],
      removeDismissals: [],
      addSuggestions: [],
      removeSuggestions: [],
    });
    expect(diffReadAlongStores(emptyReadAlongPairsStore(), emptyReadAlongPairsStore()).upsertPairs).toEqual([]);
  });

  it('removes a dismissal that was taken back', () => {
    const before = storeFromRows(
      [],
      [
        { audiobookBookId: 1, ebookBookId: 21 },
        { audiobookBookId: 1, ebookBookId: 22 },
      ],
      [],
    );
    const after = structuredClone(before);
    after.dismissed['1'] = [22];
    expect(diffReadAlongStores(before, after).removeDismissals).toEqual([{ audiobookBookId: 1, ebookBookId: 21 }]);
  });
});

function pairColumns(value: ReadAlongPairEntry) {
  return {
    ebookBookId: value.ebookBookId,
    ebookFileId: value.ebookFileId,
    ebookFileHash: value.fileHash,
    language: value.language ?? null,
    source: value.source ?? 'manual',
    pairedBy: value.pairedBy,
    pairedAt: new Date(value.pairedAt),
  };
}
