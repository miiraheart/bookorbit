import { describe, expect, it } from 'vitest';

import parity from './test-fixtures/level-parity.json';
import { LexiconBuilder } from './lexicon-file';
import { profileText, rawTokens } from '../story-guides/text/level-text';
import { levelBand, measureProfile } from './level-measure';

/** A generated word: letters only, so the tokenizer keeps it whole. Same as the generator's word(). */
function word(index: number): string {
  let text = '';
  let rest = index;
  do {
    text = String.fromCharCode(97 + (rest % 26)) + text;
    rest = Math.floor(rest / 26);
  } while (rest > 0);
  return `zq${text}`;
}

function expand(segment: string): string {
  return segment.replace(/\{g:(\d+)\.\.(\d+)\}/g, (_, from: string, to: string) => {
    const words: string[] = [];
    for (let index = Number(from); index <= Number(to); index++) words.push(word(index));
    return words.join(' ');
  });
}

function textOf(parts: (string | number)[][]): string {
  return parts.map(([segment, times]) => Array.from({ length: times as number }, () => expand(segment as string)).join(' ')).join(' ');
}

function wordList() {
  const builder = new LexiconBuilder();
  const row = (form: string, lemma: string, freq: string) => [form, 'x', lemma, 'NOM', '', '', '0', freq, '0', '0'].join('\t');
  builder.add('ortho\tphon\tlemme\tcgram\tgenre\tnombre\tfreqlemfilms2\tfreqlemlivres\tfreqfilms2\tfreqlivres');
  for (const [form, lemma, freq] of parity.explicit) builder.add(row(form!, lemma!, freq!));
  for (let index = 0; index < parity.generated.count; index++) builder.add(row(word(index), word(index), String(parity.generated.freqTop - index)));
  return builder.result();
}

describe('Measurer version 1, against book-level.py', () => {
  const list = wordList();

  it.each(parity.cases.map((testCase) => [testCase.name, testCase] as const))('%s: the same numbers, unrounded', (_, testCase) => {
    const result = measureProfile(profileText(textOf(testCase.parts)), list);
    const expected = testCase.expect as Record<string, unknown>;
    if (expected.error) {
      expect(result).toEqual({ outcome: 'too-little-text', words: expected.words });
      return;
    }
    expect(result).toEqual({
      outcome: 'measured',
      words: expected.words,
      lemmas: expected.lemmas,
      n95: expected.n95,
      n98: expected.n98,
      cov8k: expected.cov8k,
      unknownPerPage: expected.unk_per_page,
      sentenceMean: expected.sentence_mean,
      pages: expected.pages,
      cefr: expected.cefr,
    });
  });
});

describe('rawTokens', () => {
  it('strips stacked elisions with either apostrophe and keeps words joined by one inside', () => {
    expect(rawTokens('d’l’ami Qu’est jusqu’au aujourd’hui l’')).toEqual(['ami', 'est', 'au', 'aujourd’hui', 'l']);
  });

  it('splits at a soft hyphen and at a combining accent, as Python does before any clean-up', () => {
    expect(rawTokens('cha\u00adt ete\u0301')).toEqual(['cha', 't', 'ete']);
  });
});

describe('levelBand', () => {
  it('bands N95 at each limit, and C1+ when 95% is never reached', () => {
    expect([3000, 3250, 5000, 8000, 12000, 12250, null].map(levelBand)).toEqual(['B1', 'B1+', 'B1+', 'B2', 'B2+', 'C1', 'C1+']);
  });
});
