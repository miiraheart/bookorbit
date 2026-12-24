import { planReadAlongImport, type ReadAlongImportExisting } from './read-along-import';

const AT = '2026-12-01T10:00:00.000Z';

function pair(ebookBookId: number, ebookFileId: number, extra: Record<string, unknown> = {}) {
  return { ebookBookId, ebookFileId, fileHash: `h${ebookFileId}`, pairedAt: AT, pairedBy: 7, ...extra };
}

function blob(value: Record<string, unknown>): string {
  return JSON.stringify({ version: 1, pairs: {}, dismissed: {}, suggested: {}, ...value });
}

/** Forty-five pairs on audiobooks 1001.. and ebooks 2001.., like the live store. */
function livePairs(): Record<string, unknown> {
  return Object.fromEntries(Array.from({ length: 45 }, (_, index) => [String(1001 + index), pair(2001 + index, 3001 + index)]));
}

const existing: ReadAlongImportExisting = { users: new Set([7]) };
const NOW = new Date('2026-12-24T03:00:00.000Z');

describe('planReadAlongImport', () => {
  it('imports every pair of the store, with its file, hash, source, language, user and date', () => {
    const plan = planReadAlongImport(
      blob({ pairs: { ...livePairs(), 1050: pair(2050, 3050, { source: 'accepted', language: 'fr' }) } }),
      existing,
      NOW,
    );
    expect(plan.pairs).toHaveLength(46);
    expect(plan.pairs.find((row) => row.audiobookBookId === 1050)).toEqual({
      audiobookBookId: 1050,
      ebookBookId: 2050,
      ebookFileId: 3050,
      ebookFileHash: 'h3050',
      language: 'fr',
      source: 'accepted',
      pairedBy: 7,
      pairedAt: new Date(AT),
    });
    expect(plan.counts).toEqual({ pairs: 46, dismissals: 0, suggestions: 0 });
    expect(plan.pairedAtReplaced).toEqual([]);
  });

  it('imports dismissals and suggestions one row per ebook, in their stored order', () => {
    const plan = planReadAlongImport(blob({ dismissed: { 1001: [2003, 2002] }, suggested: { 1004: [2005] } }), existing, NOW);
    expect(plan.dismissals).toEqual([
      { audiobookBookId: 1001, ebookBookId: 2003 },
      { audiobookBookId: 1001, ebookBookId: 2002 },
    ]);
    expect(plan.suggestions).toEqual([{ audiobookBookId: 1004, ebookBookId: 2005 }]);
    expect(plan.counts).toEqual({ pairs: 0, dismissals: 2, suggestions: 1 });
  });

  it('imports what names a deleted or merged book as it is, for the pair prune to move or remove as it does today', () => {
    const plan = planReadAlongImport(
      blob({ pairs: { 9999: pair(8888, 7777) }, dismissed: { 9999: [8887] }, suggested: { 9998: [8886] } }),
      existing,
      NOW,
    );
    expect(plan.pairs).toEqual([expect.objectContaining({ audiobookBookId: 9999, ebookBookId: 8888, ebookFileId: 7777 })]);
    expect(plan.dismissals).toEqual([{ audiobookBookId: 9999, ebookBookId: 8887 }]);
    expect(plan.suggestions).toEqual([{ audiobookBookId: 9998, ebookBookId: 8886 }]);
  });

  it('keeps a pair whose user is gone, with no user, since that link is a foreign key', () => {
    const plan = planReadAlongImport(blob({ pairs: { 1001: pair(2001, 3001, { pairedBy: 99 }) } }), existing, NOW);
    expect(plan.pairs).toEqual([expect.objectContaining({ audiobookBookId: 1001, pairedBy: null })]);
  });

  it('keeps a pair whose date is not one, as the store serves it, with the import time, and names it', () => {
    const plan = planReadAlongImport(blob({ pairs: { 1051: pair(2051, 3051, { pairedAt: 'someday' }) } }), existing, NOW);
    expect(plan.pairs).toEqual([expect.objectContaining({ audiobookBookId: 1051, ebookBookId: 2051, ebookFileId: 3051, pairedAt: NOW })]);
    expect(plan.pairedAtReplaced).toEqual(['1051']);
    expect(plan.unreadable).toEqual([]);
    expect(plan.counts.pairs).toBe(1);
  });

  it('keeps a pair whose date the database cannot hold, or whose language is longer than any tag, and names it', () => {
    const plan = planReadAlongImport(
      blob({ pairs: { 1052: pair(2052, 3052, { pairedAt: '+275760-09-13T00:00:00.000Z', language: 'x'.repeat(40) }) } }),
      existing,
      NOW,
    );
    expect(plan.pairs).toEqual([expect.objectContaining({ audiobookBookId: 1052, pairedAt: NOW, language: null })]);
    expect(plan.pairedAtReplaced).toEqual(['1052']);
    expect(plan.languageDropped).toEqual(['1052']);
  });

  it('plans exactly what the store serves, and names what it sets aside, which stays in the old row', () => {
    const raw = blob({ pairs: { ...livePairs(), 'not-a-number': pair(2001, 3001), 1050: { ebookBookId: 'x' } }, dismissed: { 1001: 'oops' } });
    const plan = planReadAlongImport(raw, existing, NOW);
    expect(plan.pairs).toHaveLength(45);
    expect(plan.unreadable.sort()).toEqual(['1050', 'dismissed:1001', 'not-a-number']);
    expect(plan.counts).toEqual({ pairs: 45, dismissals: 0, suggestions: 0 });
  });

  it('agrees with the store about repeats and ids that are not ids, which it has always dropped', () => {
    const plan = planReadAlongImport(blob({ dismissed: { 1001: [2002, 2002, 'x', 0] } }), existing, NOW);
    expect(plan.dismissals).toEqual([{ audiobookBookId: 1001, ebookBookId: 2002 }]);
  });

  it('has nothing to import from an empty or missing row', () => {
    for (const raw of [null, '', blob({})]) {
      const plan = planReadAlongImport(raw, existing, NOW);
      expect([plan.pairs, plan.dismissals, plan.suggestions]).toEqual([[], [], []]);
    }
  });

  it('refuses a row it cannot read at all rather than import nothing', () => {
    expect(() => planReadAlongImport('{not json', existing, NOW)).toThrow('Read-along pairs could not be read');
    expect(() => planReadAlongImport(JSON.stringify({ version: 2 }), existing, NOW)).toThrow('Read-along pairs could not be read');
  });
});
