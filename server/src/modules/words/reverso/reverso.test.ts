import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { retryAfterMs, ReversoClient, REVERSO_TRANSLATE_WORD_URL } from './reverso.client';
import { ReversoPacer, ReversoUnavailableError } from './reverso.pacer';
import { cleanExample, conjugatedForms, parseConjugation, parseTranslation, ReversoReplyError, verbFormsOf } from './reverso.parse';

/** Saved once from the server on 2026-12-11; never fetched by the tests. */
const fixture = (name: string) => readFileSync(resolve(__dirname, '..', 'test-fixtures', name), 'utf8');

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' }, ...init });
}

describe('Reverso parsing (saved real replies)', () => {
  it('reads a verb: translations by frequency, examples with only the em marks kept', () => {
    const parsed = parseTranslation(JSON.parse(fixture('translate-word-chuchotait.json')));
    expect(parsed.translations[0]).toEqual({ text: 'whispered', count: 227, pos: null });
    expect(parsed.pos).toBeNull();
    expect(parsed.entries?.map((e) => [e.headword, e.isBaseForm, e.pos])).toEqual([
      ['chuchotait', false, null],
      ['chuchoter', true, 'v'],
    ]);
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
    expect(parsed.pos).toBe('n');
  });

  it('reads a phrase reply, which has examples but no usable translation', () => {
    const parsed = parseTranslation(JSON.parse(fixture('translate-segment-mots-que.json')));
    expect(parsed.translations).toEqual([]);
    expect(parsed.examples[0]!.source).toContain('<em>');
  });

  it('reads the conjugation table of a verb, with the infinitive the page names', () => {
    const conjugation = parseConjugation(fixture('conjugation-chuchoter.html'));
    expect(conjugation.infinitive).toBe('chuchoter');
    const imparfait = conjugation.tenses.find((t) => t.mood === 'Indicatif' && t.tense === 'Imparfait');
    expect(imparfait?.forms).toContain('il/elle chuchotait');
    expect(conjugation.tenses.find((t) => t.tense === 'Présent')?.forms[0]).toBe('je chuchote');
    expect(conjugation.tenses.length).toBeGreaterThan(10);
    expect(conjugatedForms(conjugation)).toEqual(expect.arrayContaining(['chuchoter', 'chuchotait', 'chuchoté', 'chuchotons']));
  });

  it('takes the infinitive Reverso resolves an inflected form to, and where the form sits', () => {
    const conjugation = parseConjugation(fixture('conjugation-rendit.html'));
    expect(conjugation.infinitive).toBe('rendre');
    expect(verbFormsOf(conjugation, 'Rendit')).toContainEqual({ mood: 'Indicatif', tense: 'Passé simple', person: 'il/elle' });
    expect(verbFormsOf(conjugation, 'rendre')).toEqual([{ mood: 'Infinitif', tense: 'Présent', person: null }]);
  });

  it('ignores the nearest verb the conjugator shows for a noun', () => {
    const conjugation = parseConjugation(fixture('conjugation-maison.html'));
    expect(conjugation.infinitive).toBe('mailler');
    expect(verbFormsOf(conjugation, 'maison')).toEqual([]);
  });

  it('refuses a failed reply, a page without a table and stray markup', () => {
    expect(() => parseTranslation({ success: false, sources: [] })).toThrow(ReversoReplyError);
    expect(() => parseTranslation('<html>')).toThrow(ReversoReplyError);
    expect(() => parseConjugation('<html><body>Just a moment...</body></html>')).toThrow(ReversoReplyError);
    expect(cleanExample('a <b onclick="x">b</b> <em>c</em><script>d</script>')).toBe('a b <em>c</em>d');
  });
});

describe('Reverso pacing and back-off', () => {
  it('runs one request at a time, each right after the one before, with no daily limit', async () => {
    const pacer = new ReversoPacer();
    const order: string[] = [];
    let inFlight = 0;
    const task = (name: string) => async () => {
      inFlight++;
      expect(inFlight).toBe(1);
      await new Promise((resolve) => setTimeout(resolve, 1));
      order.push(name);
      inFlight--;
    };
    await Promise.all([pacer.run(task('a')), pacer.run(task('b')), pacer.run(task('c'))]);
    expect(order).toEqual(['a', 'b', 'c']);
    for (let i = 0; i < 1000; i++) await pacer.run(() => Promise.resolve(i));
    expect(pacer.status()).toEqual({ state: 'ok', retryAt: null });
  });

  it('rests 30 s, then 2 min, then 10 min while failures continue, and starts over on a success', () => {
    let now = 0;
    const pacer = new ReversoPacer({ now: () => now });
    expect(pacer.markFailure().getTime()).toBe(30_000);
    expect(pacer.status()).toEqual({ state: 'unavailable', retryAt: new Date(30_000).toISOString() });
    expect(pacer.markFailure().getTime()).toBe(120_000);
    expect(pacer.markFailure().getTime()).toBe(600_000);
    expect(pacer.markFailure().getTime()).toBe(600_000);
    now = 600_001;
    expect(pacer.status().state).toBe('ok');
    pacer.markSuccess();
    expect(pacer.markFailure().getTime()).toBe(600_001 + 30_000);
  });

  it('honours a rate-limit wait as given, and "Try again now" skips a rest', async () => {
    const pacer = new ReversoPacer({ now: () => 0 });
    expect(pacer.markFailure(45 * 60_000).getTime()).toBe(45 * 60_000);
    await expect(pacer.run(() => Promise.resolve(1))).rejects.toBeInstanceOf(ReversoUnavailableError);
    pacer.skipRest();
    await expect(pacer.run(() => Promise.resolve(2))).resolves.toBe(2);
  });
});

describe('Reverso client', () => {
  function client(reply: () => Promise<Response>) {
    const fetchImpl = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(reply);
    return { fetchImpl, reverso: new ReversoClient(new ReversoPacer(), fetchImpl) };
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

  it('takes a 404 from the conjugator as "not a verb", not as Reverso failing', async () => {
    const { reverso } = client(() => Promise.resolve(new Response('', { status: 404 })));
    expect(await reverso.conjugation('xqzvbwk')).toBeNull();
    expect(reverso.status().state).toBe('ok');
  });

  it('rests exactly as long as a 429 from Reverso asks', async () => {
    const { reverso } = client(() => Promise.resolve(new Response('slow down', { status: 429, headers: { 'retry-after': '90' } })));
    const before = Date.now();
    await expect(reverso.translateWord('maison', 'La maison.', 3, 'fr-en')).rejects.toBeInstanceOf(ReversoUnavailableError);
    const retryAt = Date.parse(reverso.status().retryAt!);
    expect(retryAt - before).toBeGreaterThanOrEqual(90_000);
    expect(retryAt - before).toBeLessThan(95_000);
    expect(retryAfterMs('Thu, 01 Jan 1970 00:02:00 GMT', 60_000)).toBe(60_000);
    expect(retryAfterMs(null)).toBeUndefined();
  });

  it('takes an empty sentence answer (success false, error false) as "nothing here", not as Reverso failing', async () => {
    const empty = { success: false, error: false, sources: [{ source: 'étoiles', translations: [] }] };
    const { reverso } = client(() => Promise.resolve(jsonResponse(empty)));
    expect((await reverso.translateSegment('étoiles', 'des étoiles palpitent', 4, 'fr-en')).translations).toEqual([]);
    expect(reverso.status().state).toBe('ok');
  });
});
