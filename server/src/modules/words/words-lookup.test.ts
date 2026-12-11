import { describe, expect, it, vi } from 'vitest';

import { Lemmatizer } from './lexique/lemmatizer';
import { ReversoClient } from './reverso/reverso.client';
import { ReversoPacer, ReversoUnavailableError } from './reverso/reverso.pacer';
import type { WordsCacheRepository } from './words-cache.repository';
import { lookupKey, WordsLookupService } from './words-lookup.service';

const TABLE = [
  '# test',
  'rendit\trendre\tVER\tind:pas:3s;\t29.36',
  'chuchotait\tchuchoter\tVER\tind:imp:3s;\t4.43',
  'est\têtre\tVER\tind:pre:3s;\t25749.45',
  'est\test\tNOM\t\t131.47',
  'maison\tmaison\tNOM\t\t1031.85',
  'maisons\tmaison\tNOM\t\t300',
  "aujourd'hui\taujourd'hui\tADV\t\t900",
].join('\n');

function memoryCache() {
  const store = new Map<string, { payload: unknown; keep: boolean }>();
  const cache = {
    take: vi.fn((kind: string, key: string) => Promise.resolve((store.get(`${kind}:${key}`)?.payload as never) ?? null)),
    put: vi.fn((kind: string, key: string, payload: unknown, keep = false) => Promise.resolve(void store.set(`${kind}:${key}`, { payload, keep }))),
    keep: vi.fn((kind: string, key: string) => {
      const entry = store.get(`${kind}:${key}`);
      if (entry) entry.keep = true;
      return Promise.resolve();
    }),
    sweep: vi.fn(() => Promise.resolve(0)),
  };
  return { store, cache: cache as unknown as WordsCacheRepository & typeof cache };
}

describe('lemmatizer', () => {
  const lemmatizer = new Lemmatizer(() => TABLE);

  it('gives the lemma, category and verb form, most frequent first', () => {
    expect(lemmatizer.lemmas('Rendit')).toEqual([{ lemma: 'rendre', category: 'VER', verbForms: ['ind:pas:3s'] }]);
    expect(lemmatizer.lemmas('est').map((l) => l.lemma)).toEqual(['être', 'est']);
    expect(lemmatizer.infinitive(lemmatizer.lemmas('chuchotait'))).toBe('chuchoter');
    expect(lemmatizer.infinitive(lemmatizer.lemmas('maison'))).toBeNull();
  });

  it('drops an elided article and reads typographic apostrophes', () => {
    expect(lemmatizer.lemmas("l'maison")[0]?.lemma).toBe('maison');
    expect(lemmatizer.lemmas('aujourd’hui')[0]?.lemma).toBe("aujourd'hui");
  });

  it('lists every written form of a lemma', () => {
    expect(lemmatizer.formsOf('maison').sort()).toEqual(['maison', 'maisons']);
    expect(lemmatizer.formsOf('inconnu')).toEqual(['inconnu']);
  });
});

describe('lookups and their cache', () => {
  function setup(fetchReply: () => Promise<Response>) {
    const fetchImpl = vi.fn(fetchReply);
    const reverso = new ReversoClient(new ReversoPacer({ minGapMs: 0, sleep: () => Promise.resolve() }), fetchImpl);
    const { store, cache } = memoryCache();
    return { fetchImpl, store, cache, service: new WordsLookupService(reverso, cache, new Lemmatizer(() => TABLE)) };
  }
  const reply = () =>
    Promise.resolve(
      new Response(JSON.stringify({ success: true, sources: [{ translations: [{ translation: 'whispered', count: 9, contexts: [] }] }] }), {
        headers: { 'content-type': 'application/json' },
      }),
    );

  it('asks Reverso once per word, sentence and direction, then answers from the cache', async () => {
    const { fetchImpl, service } = setup(reply);
    const first = await service.lookup({ word: 'chuchotait', sentence: 'Elle chuchotait.', wordPos: 5 });
    const second = await service.lookup({ word: 'Chuchotait', sentence: ' Elle  chuchotait. ', wordPos: 5 });
    expect(first).toMatchObject({ cached: false, infinitive: 'chuchoter', translations: [{ text: 'whispered' }] });
    expect(second.cached).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await service.lookup({ word: 'chuchotait', sentence: 'Il chuchotait.', wordPos: 3 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('keys by the word and a hash of the sentence, never by who asked', () => {
    const key = lookupKey('Maison', 'La  maison.');
    expect(key).toBe(lookupKey('maison', 'La maison.'));
    expect(key).toMatch(/^[0-9a-f]{64}$/);
  });

  it('keeps a saved word lookup for good', async () => {
    const { store, service } = setup(reply);
    await service.lookup({ word: 'maison', sentence: 'La maison.', wordPos: 3 });
    await service.keepLookup('maison', 'La maison.');
    expect([...store.values()][0]?.keep).toBe(true);
  });

  it('uses the phrase endpoint for several words', async () => {
    const { fetchImpl, service } = setup(reply);
    const result = await service.lookup({ word: 'des mots', sentence: 'Elle chuchotait des mots.', wordPos: 16 });
    expect(result.phrase).toBe(true);
    expect(String(fetchImpl.mock.calls[0]![0])).toContain('TranslateSegment');
  });

  it('answers with the lemma and an unavailable state when Reverso is down, and stores nothing', async () => {
    const { store, service } = setup(() => Promise.resolve(new Response('no', { status: 403 })));
    const result = await service.lookup({ word: 'rendit', sentence: 'Il rendit le livre.', wordPos: 3 });
    expect(result.translations).toEqual([]);
    expect(result.lemmas[0]?.lemma).toBe('rendre');
    expect(result.provider.state).toBe('unavailable');
    expect(store.size).toBe(0);
  });

  it('caches a conjugation for good and returns null while Reverso is down', async () => {
    const { service, store } = setup(() =>
      Promise.reject(new ReversoUnavailableError({ state: 'unavailable', retryAt: null, usedToday: 0, dailyCap: 300 })),
    );
    expect(await service.conjugation('chuchoter')).toBeNull();
    expect(store.size).toBe(0);
    await expect(service.conjugation('x<script>')).rejects.toThrow();
  });
});
