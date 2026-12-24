import { InternalServerErrorException } from '@nestjs/common';
import {
  READ_ALOUD_PAIRS_SETTING_KEY,
  dismissedFor,
  dismissReadAlongCandidate,
  emptyReadAlongPairsStore,
  parseReadAlongPairsStore,
  pruneGoneAudiobooks,
  removeReadAlongPair,
  serializeReadAlongPairsStore,
  setReadAlongPair,
  suggestedFor,
  suggestReadAlongCandidate,
  toReadAlongPair,
  undismissReadAlongCandidate,
} from './read-aloud-pairs-store';

const entry = { ebookBookId: 2614, ebookFileId: 11728, fileHash: 'abc', pairedAt: '2026-11-26T10:00:00.000Z', pairedBy: 1 };

describe('read-along pairs store', () => {
  it('starts empty when no value is stored', () => {
    expect(parseReadAlongPairsStore(null)).toEqual(emptyReadAlongPairsStore());
    expect(parseReadAlongPairsStore('')).toEqual(emptyReadAlongPairsStore());
  });

  it('round trips pairs and dismissals', () => {
    const store = emptyReadAlongPairsStore();
    setReadAlongPair(store, 2238, { ...entry, source: 'accepted', language: 'en' });
    dismissReadAlongCandidate(store, 2238, 2712);
    dismissReadAlongCandidate(store, 2238, 2712);

    const back = parseReadAlongPairsStore(serializeReadAlongPairsStore(store));
    expect(back).toEqual(store);
    expect(dismissedFor(back, 2238)).toEqual([2712]);
    expect(toReadAlongPair(2238, back.pairs['2238'])).toEqual({
      audiobookBookId: 2238,
      ebookBookId: 2614,
      ebookFileId: 11728,
      fileHash: 'abc',
      source: 'accepted',
      language: 'en',
      pairedAt: entry.pairedAt,
      pairedBy: 1,
    });
  });

  it('reads the documented shape without the optional fields', () => {
    const store = parseReadAlongPairsStore(JSON.stringify({ version: 1, pairs: { '2238': entry }, dismissed: { '2238': [2712] } }));
    expect(store.pairs['2238']).toEqual({ ...entry, source: 'manual', language: null });
  });

  it('undismisses and drops the empty list', () => {
    const store = emptyReadAlongPairsStore();
    dismissReadAlongCandidate(store, 2238, 2712);
    expect(undismissReadAlongCandidate(store, 2238, 2712)).toBe(true);
    expect(undismissReadAlongCandidate(store, 2238, 2712)).toBe(false);
    expect(store.dismissed).toEqual({});
  });

  it('removes a pair and returns it', () => {
    const store = emptyReadAlongPairsStore();
    setReadAlongPair(store, 2238, entry);
    expect(removeReadAlongPair(store, 2238)).toEqual(entry);
    expect(removeReadAlongPair(store, 2238)).toBeNull();
  });

  it('skips malformed entries but keeps the rest', () => {
    const store = parseReadAlongPairsStore(
      JSON.stringify({ version: 1, pairs: { '2238': entry, '9': { ebookBookId: 'x' }, abc: entry }, dismissed: { '2238': [1, 'x', 1] } }),
    );
    expect(Object.keys(store.pairs)).toEqual(['2238']);
    expect(store.dismissed).toEqual({ '2238': [1] });
    const written = JSON.parse(serializeReadAlongPairsStore(store));
    expect(written.pairs).toMatchObject({ '9': { ebookBookId: 'x' }, abc: entry });
  });

  it('round trips suggestions, once each, and never puts forward a dismissed ebook', () => {
    const store = emptyReadAlongPairsStore();
    expect(suggestReadAlongCandidate(store, 6618, 2588)).toBe(true);
    expect(suggestReadAlongCandidate(store, 6618, 2588)).toBe(false);
    dismissReadAlongCandidate(store, 6618, 5281);
    expect(suggestReadAlongCandidate(store, 6618, 5281)).toBe(false);

    const back = parseReadAlongPairsStore(serializeReadAlongPairsStore(store));
    expect(back).toEqual(store);
    expect(suggestedFor(back, 6618)).toEqual([2588]);
    expect(suggestedFor(back, 1)).toEqual([]);
  });

  it('reads a store written before suggestions existed and keeps a malformed suggestion as stored', () => {
    expect(parseReadAlongPairsStore(JSON.stringify({ version: 1, pairs: {}, dismissed: {} })).suggested).toEqual({});
    const store = parseReadAlongPairsStore(JSON.stringify({ version: 1, pairs: {}, dismissed: {}, suggested: { '6618': [2588], abc: [1] } }));
    expect(store.suggested).toEqual({ '6618': [2588] });
    expect(JSON.parse(serializeReadAlongPairsStore(store)).suggested).toEqual({ '6618': [2588], abc: [1] });
  });

  it('throws on unreadable JSON or an unknown version so a write never wipes the pairs', () => {
    expect(() => parseReadAlongPairsStore('{not json')).toThrow();
    expect(() => parseReadAlongPairsStore(JSON.stringify({ version: 2, pairs: {} }))).toThrow(InternalServerErrorException);
    expect(() => parseReadAlongPairsStore('[]')).toThrow();
  });

  it('answers without the setting key or the stored version, and keeps both for the log', () => {
    for (const raw of ['{not json', JSON.stringify({ version: 2, pairs: {} }), 'null']) {
      const error = (() => {
        try {
          parseReadAlongPairsStore(raw);
        } catch (caught) {
          return caught as InternalServerErrorException & { detail?: string };
        }
        return null;
      })();
      expect(error).toBeInstanceOf(InternalServerErrorException);
      expect(error!.message).not.toContain(READ_ALOUD_PAIRS_SETTING_KEY);
      expect(error!.message).not.toMatch(/version/);
      expect(error!.detail).toContain(READ_ALOUD_PAIRS_SETTING_KEY);
    }
  });

  it('refuses an unreadable store with an HTTP exception, never a bare error', () => {
    for (const raw of ['{not json', JSON.stringify({ version: 2, pairs: {} }), 'null', '{"version":{"toString":null},"pairs":{}}']) {
      expect(() => parseReadAlongPairsStore(raw)).toThrow(InternalServerErrorException);
    }
  });
});

describe('pruneGoneAudiobooks', () => {
  function storeWith() {
    const store = emptyReadAlongPairsStore();
    setReadAlongPair(store, 10, entry);
    setReadAlongPair(store, 20, { ...entry, ebookBookId: 2700 });
    setReadAlongPair(store, 30, { ...entry, ebookBookId: 2800 });
    dismissReadAlongCandidate(store, 20, 5);
    suggestReadAlongCandidate(store, 20, 6);
    dismissReadAlongCandidate(store, 40, 7);
    return store;
  }

  it('removes the pair, dismissals and suggestions of a deleted audiobook and keeps the rest', () => {
    const store = storeWith();
    const result = pruneGoneAudiobooks(
      store,
      new Map([
        [10, { exists: true, mergedInto: null }],
        [20, { exists: false, mergedInto: null }],
        [40, { exists: false, mergedInto: null }],
      ]),
    );
    expect(result).toEqual({ removed: [{ ...entry, ebookBookId: 2700, audiobookBookId: 20 }], moved: [] });
    expect(Object.keys(store.pairs).sort()).toEqual(['10', '30']);
    expect(dismissedFor(store, 20)).toEqual([]);
    expect(dismissedFor(store, 40)).toEqual([]);
    expect(suggestedFor(store, 20)).toEqual([]);
  });

  it('moves a merged audiobook pair and its dismissals to the book it was merged into', () => {
    const store = storeWith();
    const result = pruneGoneAudiobooks(
      store,
      new Map([
        [20, { exists: false, mergedInto: 25 }],
        [25, { exists: true, mergedInto: null }],
      ]),
    );
    expect(result).toEqual({ removed: [], moved: [[20, 25]] });
    expect(store.pairs['25']).toMatchObject({ ebookBookId: 2700 });
    expect(store.pairs['20']).toBeUndefined();
    expect(dismissedFor(store, 25)).toEqual([5]);
  });

  it('never overwrites the pair the merge target already has', () => {
    const store = storeWith();
    const result = pruneGoneAudiobooks(
      store,
      new Map([
        [20, { exists: false, mergedInto: 10 }],
        [10, { exists: true, mergedInto: null }],
      ]),
    );
    expect(result).toEqual({ removed: [{ ...entry, ebookBookId: 2700, audiobookBookId: 20 }], moved: [] });
    expect(store.pairs['10']).toMatchObject({ ebookBookId: 2614 });
  });

  it('never writes over an unreadable pair or dismissal kept at the merge target', () => {
    const raw = JSON.stringify({
      version: 1,
      pairs: { '20': entry, '25': { broken: true } },
      dismissed: { '20': [5], '25': 'not-a-list' },
      suggested: {},
    });
    const store = parseReadAlongPairsStore(raw);
    const result = pruneGoneAudiobooks(
      store,
      new Map([
        [20, { exists: false, mergedInto: 25 }],
        [25, { exists: true, mergedInto: null }],
      ]),
    );
    expect(result.moved).toEqual([]);
    expect(result.removed).toEqual([expect.objectContaining({ audiobookBookId: 20, ebookBookId: 2614, fileHash: 'abc' })]);
    const back = JSON.parse(serializeReadAlongPairsStore(store)) as { pairs: Record<string, unknown>; dismissed: Record<string, unknown> };
    expect(back.pairs['25']).toEqual({ broken: true });
    expect(back.dismissed['25']).toBe('not-a-list');
  });
});
