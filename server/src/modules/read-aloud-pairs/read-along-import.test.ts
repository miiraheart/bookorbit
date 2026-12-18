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

function existing(overrides: Partial<ReadAlongImportExisting> = {}): ReadAlongImportExisting {
  const books = new Set<number>();
  for (let index = 0; index < 60; index++) books.add(1001 + index).add(2001 + index);
  const files = new Set(Array.from({ length: 60 }, (_, index) => 3001 + index));
  return { books, files, users: new Set([7]), ...overrides };
}

describe('planReadAlongImport', () => {
  it('imports every pair of the store, with its file, hash, source, language, user and date', () => {
    const plan = planReadAlongImport(blob({ pairs: { ...livePairs(), 1050: pair(2050, 3050, { source: 'accepted', language: 'fr' }) } }), existing());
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
    expect(plan.counts).toEqual({
      pairs: { stored: 46, imported: 46, skipped: 0, unreadable: 0 },
      dismissals: { stored: 0, imported: 0, skipped: 0, unreadable: 0 },
      suggestions: { stored: 0, imported: 0, skipped: 0, unreadable: 0 },
    });
    expect(plan.balanced).toBe(true);
  });

  it('imports dismissals and suggestions one row per ebook, shared and with no user', () => {
    const plan = planReadAlongImport(blob({ dismissed: { 1001: [2002, 2003] }, suggested: { 1004: [2005] } }), existing());
    expect(plan.dismissals).toEqual([
      { audiobookBookId: 1001, ebookBookId: 2002 },
      { audiobookBookId: 1001, ebookBookId: 2003 },
    ]);
    expect(plan.suggestions).toEqual([{ audiobookBookId: 1004, ebookBookId: 2005 }]);
    expect(plan.counts.dismissals).toEqual({ stored: 2, imported: 2, skipped: 0, unreadable: 0 });
  });

  it('skips and reports what names an audiobook that no longer exists, so nothing points at a missing book', () => {
    const books = existing().books;
    books.delete(1003);
    const plan = planReadAlongImport(
      blob({ pairs: livePairs(), dismissed: { 1003: [2004] }, suggested: { 1003: [2009], 1006: [2999] } }),
      existing({ books }),
    );
    expect(plan.pairs).toHaveLength(44);
    expect(plan.skipped).toEqual([
      {
        kind: 'pair',
        audiobookBookId: 1003,
        ebookBookId: 2003,
        reason: 'audiobook-gone',
        entry: pair(2003, 3003, { source: 'manual', language: null }),
      },
      { kind: 'dismissal', audiobookBookId: 1003, ebookBookId: 2004, reason: 'audiobook-gone' },
      { kind: 'suggestion', audiobookBookId: 1003, ebookBookId: 2009, reason: 'audiobook-gone' },
      { kind: 'suggestion', audiobookBookId: 1006, ebookBookId: 2999, reason: 'ebook-gone' },
    ]);
    expect(plan.counts.pairs).toEqual({ stored: 45, imported: 44, skipped: 1, unreadable: 0 });
    expect(plan.balanced).toBe(true);
  });

  it('keeps a pair whose ebook, file or user is gone, with that link empty, as the store shows it today', () => {
    const plan = planReadAlongImport(blob({ pairs: { 1001: pair(2999, 3999, { pairedBy: 99 }) } }), existing());
    expect(plan.pairs).toEqual([
      expect.objectContaining({ audiobookBookId: 1001, ebookBookId: null, ebookFileId: null, ebookFileHash: 'h3999', pairedBy: null }),
    ]);
    expect(plan.skipped).toEqual([]);
  });

  it('counts entries it cannot read and leaves them to the old row, which it never changes', () => {
    const raw = blob({ pairs: { ...livePairs(), 'not-a-number': pair(2001, 3001), 1050: { ebookBookId: 'x' } }, dismissed: { 1001: 'oops' } });
    const plan = planReadAlongImport(raw, existing());
    expect(plan.pairs).toHaveLength(45);
    expect(plan.unreadable.sort()).toEqual(['1050', 'dismissed:1001', 'not-a-number']);
    expect(plan.counts.pairs).toEqual({ stored: 47, imported: 45, skipped: 0, unreadable: 2 });
    expect(plan.counts.dismissals).toEqual({ stored: 1, imported: 0, skipped: 0, unreadable: 1 });
    expect(plan.balanced).toBe(true);
  });

  it('has nothing to import from an empty or missing row', () => {
    for (const raw of [null, '', blob({})]) {
      const plan = planReadAlongImport(raw, existing());
      expect([plan.pairs, plan.dismissals, plan.suggestions, plan.skipped]).toEqual([[], [], [], []]);
      expect(plan.balanced).toBe(true);
    }
  });

  it('refuses a row it cannot read at all rather than import nothing', () => {
    expect(() => planReadAlongImport('{not json', existing())).toThrow('Read-along pairs could not be read');
    expect(() => planReadAlongImport(JSON.stringify({ version: 2 }), existing())).toThrow('Read-along pairs could not be read');
  });
});
