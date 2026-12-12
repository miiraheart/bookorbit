import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { parseConjugation, parseTranslation, verbFormsOf } from './reverso.parse';
import { needsSentence, readWord, sentenceReadsAsOther, type VerbMatch } from './word-reading';

/** Real replies saved from the server on 2026-12-12; never fetched by the tests. */
const fixture = (name: string) => readFileSync(resolve(__dirname, '..', 'test-fixtures', name), 'utf8');

function read(word: string, name: string, conjugation: string) {
  const parsed = parseTranslation(JSON.parse(fixture(`translate-word-${name}.json`)));
  const table = parseConjugation(fixture(`conjugation-${conjugation}.html`));
  const verbForms = verbFormsOf(table, word);
  const verb: VerbMatch | null = verbForms.length ? { table, verbForms } : null;
  const segment = needsSentence(parsed, verb) ? parseTranslation(JSON.parse(fixture(`translate-segment-${name}.json`))) : null;
  return readWord(word, parsed, verb, sentenceReadsAsOther(parsed, segment));
}

describe('one reading per word, from Reverso alone', () => {
  it('reads "étoiles" (des étoiles palpitent) as the plural noun of étoile, with étoiler only as an aside', () => {
    const reading = read('étoiles', 'etoiles', 'etoiles');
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
});
