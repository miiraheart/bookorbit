import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { parseConjugation, parseTranslation, verbFormsOf } from './reverso.parse';
import { needsSentence, readWord, type VerbMatch } from './word-reading';

/** Real replies saved from the server on 2026-12-12; never fetched by the tests. */
const fixture = (name: string) => readFileSync(resolve(__dirname, '..', 'test-fixtures', name), 'utf8');

const asked: string[] = [];

function read(word: string, name: string, conjugation: string | null) {
  const parsed = parseTranslation(JSON.parse(fixture(`translate-word-${name}.json`)));
  const table = conjugation ? parseConjugation(fixture(`conjugation-${conjugation}.html`)) : null;
  const verbForms = table ? verbFormsOf(table, word) : [];
  const verb: VerbMatch | null = table && verbForms.length ? { table, verbForms } : null;
  const segment = needsSentence(parsed, verb, word)
    ? parseTranslation(JSON.parse(fixture(`translate-segment-${name}.json`)), { emptyIsAnswer: true })
    : null;
  if (segment) asked.push(name);
  return readWord(word, parsed, verb, segment);
}

const texts = (reading: { translations: { text: string }[] }) => reading.translations.map((t) => t.text);

describe('one reading per word, from Reverso alone', () => {
  it('reads "étoiles" (des étoiles palpitent) as the plural noun of étoile, with étoiler only as an aside', () => {
    const reading = read('étoiles', 'etoiles', 'etoiles');
    expect(asked).toContain('etoiles');
    expect(reading).toMatchObject({ lemma: 'étoile', pos: 'npl', verbForms: [], conjugation: null });
    expect(reading.translations.map((t) => t.text)).toContain('stars');
    expect(reading.alsoVerb?.infinitive).toBe('étoiler');
    expect(reading.alsoVerb?.verbForms).toContainEqual({ mood: 'Indicatif', tense: 'Présent', person: 'tu' });
  });

  it('reads "aperçut" as apercevoir, passé simple, a verb, without the noun aperçu translations', () => {
    const reading = read('aperçut', 'apercut', 'apercut');
    expect(reading).toMatchObject({ lemma: 'apercevoir', pos: 'v', alsoVerb: null });
    expect(reading.verbForms).toContainEqual({ mood: 'Indicatif', tense: 'Passé simple', person: 'il/elle' });
    expect(reading.translations.map((t) => t.text)).toEqual(expect.arrayContaining(['saw', 'spotted', 'noticed']));
    expect(reading.translations.map((t) => t.text)).not.toContain('overview');
  });

  it('reads "fourmis" as the plural of the headword Reverso gives, fourmi', () => {
    const reading = read('fourmis', 'fourmis', 'fourmis');
    expect(reading).toMatchObject({ lemma: 'fourmi', pos: 'n', verbForms: [], alsoVerb: null });
    expect(reading.translations[0]?.text).toBe('ants');
  });

  it('lets the sentence decide a true ambiguity: "tu portes" is porter, "les portes" is porte', () => {
    const verb = read('portes', 'portes-verb', 'portes');
    expect(verb).toMatchObject({ lemma: 'porter', pos: 'v' });
    expect(verb.verbForms).toContainEqual({ mood: 'Indicatif', tense: 'Présent', person: 'tu' });
    expect(verb.translations.map((t) => t.text)).toContain('wear');
    expect(verb.translations.map((t) => t.text)).not.toContain('doors');

    const noun = read('portes', 'portes-noun', 'portes');
    expect(noun).toMatchObject({ lemma: 'porte', pos: 'n', verbForms: [], conjugation: null });
    expect(noun.translations.map((t) => t.text)).toContain('doors');
    expect(noun.translations.map((t) => t.text)).not.toContain('wear');
    expect(noun.alsoVerb?.infinitive).toBe('porter');
  });

  it.each([
    ['livre', 'livre-verb', 'livrer', 'deliver', 'book'],
    ['marche', 'marche-verb', 'marcher', 'walk', 'walking'],
    ['ferme', 'ferme-verb', 'fermer', 'close', 'farm'],
  ])('reads "%s" as a verb when the sentence does (%s)', (word, name, infinitive, meaning, noun) => {
    const reading = read(word, name, word);
    expect(reading).toMatchObject({ lemma: infinitive, pos: 'v', alsoVerb: null });
    expect(reading.verbForms).toContainEqual(expect.objectContaining({ mood: 'Indicatif', tense: 'Présent' }));
    expect(texts(reading)).toContain(meaning);
    expect(texts(reading)).not.toContain(noun);
  });

  it.each([
    ['livre', 'livre-noun', 'n', 'book', 'deliver', 'livrer'],
    ['marche', 'marche-noun', 'n', 'walking', 'hike', 'marcher'],
    ['ferme', 'ferme-noun', 'n', 'farm', 'close', 'fermer'],
  ])('reads "%s" as a noun when the sentence does (%s)', (word, name, pos, meaning, verbMeaning, infinitive) => {
    const reading = read(word, name, word);
    expect(reading).toMatchObject({ lemma: word, pos, verbForms: [], conjugation: null });
    expect(texts(reading)).toContain(meaning);
    expect(texts(reading)).not.toContain(verbMeaning);
    expect(reading.alsoVerb?.infinitive).toBe(infinitive);
  });

  it('keeps the noun headword translations out of the verb reading of "tu portes"', () => {
    const reading = read('portes', 'portes-verb', 'portes');
    expect(texts(reading)).not.toEqual(expect.arrayContaining(['gateway']));
    expect(texts(reading)).not.toContain('doorways');
  });

  it('takes the meaning from the sentence when Reverso rewrote the word (peut-être became "peut être")', () => {
    const reading = read('peut-être', 'peut-etre', null);
    expect(reading).toMatchObject({ lemma: 'peut-être', pos: 'adv', verbForms: [] });
    expect(texts(reading)[0]).toBe('maybe it was him');
    expect(texts(reading)).not.toContain('can be');
  });
});
