import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { ReversoClient, REVERSO_TRANSLATE_WORD_URL } from './reverso.client';
import { ReversoPacer, ReversoUnavailableError } from './reverso.pacer';
import { cleanExample, parseConjugation, parseTranslation, ReversoReplyError } from './reverso.parse';

/** Saved once from the server on 2026-12-11; never fetched by the tests. */
const fixture = (name: string) => readFileSync(resolve(__dirname, '..', 'test-fixtures', name), 'utf8');

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' }, ...init });
}

describe('Reverso parsing (saved real replies)', () => {
  it('reads a verb: translations by frequency, examples with only the em marks kept', () => {
    const parsed = parseTranslation(JSON.parse(fixture('translate-word-chuchotait.json')));
    expect(parsed.translations[0]).toEqual({ text: 'whispered', count: 227, pos: null });
    expect(parsed.translations.map((t) => t.text)).not.toContain('...');
    expect(parsed.examples.length).toBeGreaterThan(0);
    expect(parsed.examples[0]!.source).toContain('<em>chuchotait</em>');
    expect(parsed.examples[0]!.target).toContain('<em>whispered</em>');
  });

  it('reads a noun with its part of speech', () => {
    const parsed = parseTranslation(JSON.parse(fixture('translate-word-maison.json')));
    expect(parsed.translations.slice(0, 2)).toEqual([
      { text: 'house', count: 621268, pos: 'n' },
      { text: 'home', count: 354248, pos: 'n' },
    ]);
  });

  it('reads a phrase reply, which has examples but no usable translation', () => {
    const parsed = parseTranslation(JSON.parse(fixture('translate-segment-mots-que.json')));
    expect(parsed.translations).toEqual([]);
    expect(parsed.examples[0]!.source).toContain('<em>');
  });

  it('reads the conjugation table of a verb', () => {
    const conjugation = parseConjugation(fixture('conjugation-chuchoter.html'), 'chuchoter');
    const imparfait = conjugation.tenses.find((t) => t.mood === 'Indicatif' && t.tense === 'Imparfait');
    expect(imparfait?.forms).toContain('il/elle chuchotait');
    expect(conjugation.tenses.find((t) => t.tense === 'Présent')?.forms[0]).toBe('je chuchote');
    expect(conjugation.tenses.length).toBeGreaterThan(10);
  });

  it('refuses a failed reply, a page without a table and stray markup', () => {
    expect(() => parseTranslation({ success: false, sources: [] })).toThrow(ReversoReplyError);
    expect(() => parseTranslation('<html>')).toThrow(ReversoReplyError);
    expect(() => parseConjugation('<html><body>Just a moment...</body></html>', 'x')).toThrow(ReversoReplyError);
    expect(cleanExample('a <b onclick="x">b</b> <em>c</em><script>d</script>')).toBe('a b <em>c</em>d');
  });
});

describe('Reverso pacing and back-off', () => {
  it('runs one request at a time, at least 2.5 s apart', async () => {
    let now = 0;
    const waits: number[] = [];
    const pacer = new ReversoPacer({
      now: () => now,
      sleep: (ms) => {
        waits.push(ms);
        now += ms;
        return Promise.resolve();
      },
    });
    const order: string[] = [];
    await Promise.all([
      pacer.run(() => Promise.resolve(order.push('a'))),
      pacer.run(() => Promise.resolve(order.push('b'))),
      pacer.run(() => Promise.resolve(order.push('c'))),
    ]);
    expect(order).toEqual(['a', 'b', 'c']);
    expect(waits).toEqual([2500, 2500]);
  });

  it('stops at the daily cap and starts again the next day', async () => {
    let now = new Date(2026, 11, 11, 10).getTime();
    const pacer = new ReversoPacer({ dailyCap: 2, minGapMs: 0, now: () => now, sleep: () => Promise.resolve() });
    await pacer.run(() => Promise.resolve(1));
    await pacer.run(() => Promise.resolve(2));
    await expect(pacer.run(() => Promise.resolve(3))).rejects.toBeInstanceOf(ReversoUnavailableError);
    expect(pacer.status().state).toBe('capped');
    now += 24 * 60 * 60 * 1000;
    expect(pacer.status()).toMatchObject({ state: 'ok', usedToday: 0 });
  });

  it('backs off an hour after a failure, doubling while failures continue, and recovers on success', () => {
    let now = 0;
    const pacer = new ReversoPacer({ now: () => now });
    expect(pacer.markFailure().getTime()).toBe(3_600_000);
    expect(pacer.status().state).toBe('unavailable');
    expect(pacer.markFailure().getTime()).toBe(7_200_000);
    now = 7_200_001;
    expect(pacer.status().state).toBe('ok');
    pacer.markSuccess();
    expect(pacer.markFailure().getTime()).toBe(7_200_001 + 3_600_000);
  });
});

describe('Reverso client', () => {
  function client(reply: () => Promise<Response>) {
    const fetchImpl = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(reply);
    return { fetchImpl, reverso: new ReversoClient(new ReversoPacer({ minGapMs: 0, sleep: () => Promise.resolve() }), fetchImpl) };
  }

  it('sends only the word, its sentence and the extension fields, with a Chrome agent', async () => {
    const { fetchImpl, reverso } = client(() => Promise.resolve(jsonResponse(JSON.parse(fixture('translate-word-maison.json')))));
    await reverso.translateWord('maison', 'La maison est grande.', 3, 'fr-en');
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(REVERSO_TRANSLATE_WORD_URL);
    expect(Object.keys(init!.headers as Record<string, string>)).toEqual(['User-Agent', 'Content-Type']);
    expect(JSON.parse(init!.body as string)).toEqual({
      Source: 'La maison est grande.',
      Word: 'maison',
      Direction: 'fr-en',
      WordPos: '3',
      PageUrl: '0',
      PageTitle: '0',
      ReversoPage: 'null',
      DeviceId: '0',
      UiLang: 'en',
      Origin: 'chromeextension',
      AccessToken: '',
      AppId: '0',
    });
  });

  it.each([
    ['a 403', () => Promise.resolve(new Response('Forbidden', { status: 403 }))],
    [
      'an HTML challenge page',
      () => Promise.resolve(new Response('<html>Just a moment...</html>', { status: 200, headers: { 'content-type': 'text/html' } })),
    ],
    ['success:false', () => Promise.resolve(jsonResponse({ success: false, error: true, sources: [] }))],
  ])('marks Reverso unavailable for an hour on %s, without asking again meanwhile', async (_label, reply) => {
    const { fetchImpl, reverso } = client(reply);
    await expect(reverso.translateWord('maison', 'La maison.', 3, 'fr-en')).rejects.toBeInstanceOf(ReversoUnavailableError);
    expect(reverso.status().state).toBe('unavailable');
    await expect(reverso.translateWord('maison', 'La maison.', 3, 'fr-en')).rejects.toBeInstanceOf(ReversoUnavailableError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
