import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { ReversoClient } from './reverso/reverso.client';
import { ReversoPacer } from './reverso/reverso.pacer';
import type { WordsCacheRepository } from './words-cache.repository';
import { lookupKey, WordsLookupService } from './words-lookup.service';

const fixture = (name: string) => readFileSync(resolve(__dirname, 'test-fixtures', name), 'utf8');
const CONJUGATIONS: Record<string, string> = {
  chuchotait: 'conjugation-chuchoter.html',
  rendit: 'conjugation-rendit.html',
  maison: 'conjugation-maison.html',
};

/** Reverso as saved from the server: TranslateWord answers, the conjugator knows three pages and 404s the rest. */
function reverso(input: string): Promise<Response> {
  const page = /conjugation-french-verb-(.+)\.html$/.exec(input)?.[1];
  if (page) {
    const name = CONJUGATIONS[decodeURIComponent(page)];
    return Promise.resolve(name ? new Response(fixture(name), { headers: { 'content-type': 'text/html' } }) : new Response('', { status: 404 }));
  }
  const body = { success: true, sources: [{ translations: [{ translation: 'whispered', count: 9, pos: null, contexts: [] }] }] };
  return Promise.resolve(new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } }));
}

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
    takeMany: vi.fn((kind: string, keys: readonly string[]) =>
      Promise.resolve(new Map(keys.flatMap((key) => (store.has(`${kind}:${key}`) ? [[key, store.get(`${kind}:${key}`)!.payload]] : [])))),
    ),
  };
  return { store, cache: cache as unknown as WordsCacheRepository & typeof cache };
}

describe('lookups and their cache', () => {
  function setup(fetchReply: (input: string) => Promise<Response> = reverso) {
    const fetchImpl = vi.fn(fetchReply);
    const client = new ReversoClient(new ReversoPacer(), fetchImpl);
    const { store, cache } = memoryCache();
    return { fetchImpl, store, cache, service: new WordsLookupService(client, cache) };
  }
  const translateCalls = (fetchImpl: { mock: { calls: unknown[][] } }) =>
    fetchImpl.mock.calls.filter(([url]) => String(url).includes('Translate')).length;

  it('points Reverso at the word in the sentence it sends, once spaces are tidied', async () => {
    const { fetchImpl, service } = setup();
    await service.lookup({ word: 'chuchotait', sentence: '  Elle   chuchotait.', wordPos: 9 });
    const [, init] = fetchImpl.mock.calls.find(([url]) => String(url).includes('TranslateWord'))! as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { Source: string; WordPos: string };
    expect(body.Source).toBe('Elle chuchotait.');
    expect(body.Source.slice(Number(body.WordPos))).toMatch(/^chuchotait/);
  });

  it('asks Reverso once per word, sentence and direction, then answers from the cache', async () => {
    const { fetchImpl, service } = setup();
    const first = await service.lookup({ word: 'chuchotait', sentence: 'Elle chuchotait.', wordPos: 5 });
    const second = await service.lookup({ word: 'Chuchotait', sentence: ' Elle  chuchotait. ', wordPos: 5 });
    expect(first).toMatchObject({ cached: false, lemma: 'chuchoter', pos: 'v', translations: [{ text: 'whispered' }] });
    expect(first.verbForms).toContainEqual({ mood: 'Indicatif', tense: 'Imparfait', person: 'il/elle' });
    expect(first.conjugation?.infinitive).toBe('chuchoter');
    expect(second.cached).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    await service.lookup({ word: 'chuchotait', sentence: 'Il chuchotait.', wordPos: 3 });
    expect(translateCalls(fetchImpl)).toBe(2);
  });

  it('takes the lemma from Reverso only, and shows the word as written when Reverso gives none', async () => {
    const { service } = setup();
    expect(await service.lookup({ word: 'rendit', sentence: 'Il rendit le livre.', wordPos: 3 })).toMatchObject({ lemma: 'rendre' });
    expect(await service.lookup({ word: 'maison', sentence: 'La maison.', wordPos: 3 })).toMatchObject({
      lemma: 'maison',
      verbForms: [],
      conjugation: null,
    });
    expect(await service.lookup({ word: 'lentement', sentence: 'Il marche lentement.', wordPos: 10 })).toMatchObject({ lemma: 'lentement' });
  });

  it('keeps the table of a verb it met, so the export and the underline can use it', async () => {
    const { service } = setup();
    await service.lookup({ word: 'rendit', sentence: 'Il rendit le livre.', wordPos: 3 });
    const tables = await service.cachedConjugations(['rendre', 'maison']);
    expect(tables.get('rendre')?.infinitive).toBe('rendre');
    expect(tables.has('maison')).toBe(false);
  });

  it('asks Reverso again at once when the reader presses "Try again now"', async () => {
    let down = true;
    const { service } = setup((input) => (down ? Promise.resolve(new Response('no', { status: 503 })) : reverso(input)));
    expect((await service.lookup({ word: 'maison', sentence: 'La maison.', wordPos: 3 })).provider.state).toBe('unavailable');
    down = false;
    expect((await service.lookup({ word: 'maison', sentence: 'La maison.', wordPos: 3 })).provider.state).toBe('unavailable');
    const retried = await service.lookup({ word: 'maison', sentence: 'La maison.', wordPos: 3, retryNow: true });
    expect(retried.provider.state).toBe('ok');
    expect(retried.translations[0]?.text).toBe('whispered');
  });

  it('keys by the word and a hash of the sentence, never by who asked', () => {
    const key = lookupKey('Maison', 'La  maison.');
    expect(key).toBe(lookupKey('maison', 'La maison.'));
    expect(key).toMatch(/^[0-9a-f]{64}$/);
  });

  it('keeps a saved word lookup for good', async () => {
    const { store, service } = setup();
    await service.lookup({ word: 'maison', sentence: 'La maison.', wordPos: 3 });
    await service.keepLookup('maison', 'La maison.');
    expect(store.size).toBe(2);
    expect([...store.values()].every((entry) => entry.keep)).toBe(true);
  });

  it('uses the phrase endpoint for several words', async () => {
    const { fetchImpl, service } = setup();
    const result = await service.lookup({ word: 'des mots', sentence: 'Elle chuchotait des mots.', wordPos: 16 });
    expect(result.phrase).toBe(true);
    expect(String(fetchImpl.mock.calls[0]![0])).toContain('TranslateSegment');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('answers with the word as written and an unavailable state when Reverso is down, and stores nothing', async () => {
    const { store, service } = setup(() => Promise.resolve(new Response('no', { status: 403 })));
    const result = await service.lookup({ word: 'rendit', sentence: 'Il rendit le livre.', wordPos: 3 });
    expect(result.translations).toEqual([]);
    expect(result.lemma).toBe('rendit');
    expect(result.provider.state).toBe('unavailable');
    expect(store.size).toBe(0);
  });
});
