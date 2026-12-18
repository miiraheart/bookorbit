import { createHash } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { LexiconBuilder, pythonFloat, readLexiconFile } from './lexicon-file';

/** A made-up row in the word list's shape: ortho, phon, lemme, cgram, genre, nombre, freqlemfilms2, freqlemlivres, freqfilms2, freqlivres. */
const row = (form: string, lemma: string, freq: string) => [form, 'x', lemma, 'NOM', '', '', '0', freq, '0', '0'].join('\t');
const HEADER = ['ortho', 'phon', 'lemme', 'cgram', 'genre', 'nombre', 'freqlemfilms2', 'freqlemlivres', 'freqfilms2', 'freqlivres'].join('\t');

function build(lines: string[]) {
  const builder = new LexiconBuilder();
  for (const line of lines) builder.add(line);
  return builder.result();
}

describe('LexiconBuilder', () => {
  it('skips the header, lowercases forms and lemmas, and keeps per form the most frequent row, the first one on a tie', () => {
    const lexicon = build([
      HEADER,
      row('Maison', 'Maison', '120.5'),
      row('porte', 'porter', '3'),
      row('porte', 'porte', '40'),
      row('porte', 'portier', '40'),
      row('bref', 'bref', '7'),
      row('bref', 'brièvement', '7'),
    ]);
    expect(lexicon.forms.get('maison')).toBe('maison');
    expect(lexicon.forms.get('porte')).toBe('porte');
    expect(lexicon.forms.get('bref')).toBe('bref');
    expect(lexicon.forms.size).toBe(3);
  });

  it('keeps per lemma its highest frequency, even from a row that loses its form', () => {
    const lexicon = build([HEADER, row('a', 'x', '5'), row('b', 'x', '9'), row('a', 'y', '50'), row('c', 'y', '1')]);
    expect(lexicon.lemmas.get('x')).toEqual({ freq: 9, rank: 2 });
    expect(lexicon.lemmas.get('y')).toEqual({ freq: 50, rank: 1 });
  });

  it('ranks lemmas by frequency, ties in the order they first appear in the file', () => {
    const lexicon = build([
      HEADER,
      row('t1', 'tie-b', '0.07'),
      row('t2', 'tie-a', '0.07'),
      row('big', 'big', '900'),
      row('t3', 'tie-c', '0.07'),
      row('z', 'zero', ''),
    ]);
    const ranked = [...lexicon.lemmas.entries()].sort((a, b) => a[1].rank - b[1].rank).map(([lemma]) => lemma);
    expect(ranked).toEqual(['big', 'tie-b', 'tie-a', 'tie-c', 'zero']);
    expect(lexicon.lemmas.get('zero')).toEqual({ freq: 0, rank: 5 });
  });

  it('skips rows with fewer than ten columns and reads a frequency it cannot parse as 0', () => {
    const lexicon = build([HEADER, 'short\trow\tonly', row('mot', 'mot', 'n/a'), row('mot', 'autre', '1')]);
    expect(lexicon.forms.get('mot')).toBe('autre');
    expect(lexicon.lemmas.get('mot')).toEqual({ freq: 0, rank: 2 });
    expect(lexicon.forms.has('short')).toBe(false);
  });
});

describe('pythonFloat', () => {
  it("reads numbers as Python's float does, 0 for anything else", () => {
    expect(pythonFloat('12.5')).toBe(12.5);
    expect(pythonFloat(' 3 ')).toBe(3);
    expect(pythonFloat('1e3')).toBe(1000);
    expect(pythonFloat('.5')).toBe(0.5);
    expect(pythonFloat('1_000.5')).toBe(1000.5);
    expect(pythonFloat('-inf')).toBe(-Infinity);
    expect(pythonFloat('')).toBe(0);
    expect(pythonFloat('1,5')).toBe(0);
    expect(pythonFloat('0x10')).toBe(0);
  });
});

describe('readLexiconFile', () => {
  it('hashes the bytes as they are and reads every line ending, dropping bytes that are not UTF-8', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lexicon-'));
    const path = join(dir, 'list.tsv');
    const bytes = Buffer.concat([
      Buffer.from(`${HEADER}\r\n${row('élan', 'élan', '4')}\r\n${row('café', 'café', '2')}\r`),
      Buffer.from(row('ab', 'ab', '1').replace('ab', 'aÿb'), 'latin1'),
      Buffer.from('\n'),
    ]);
    await writeFile(path, bytes);

    const { sha256, lexicon } = await readLexiconFile(path);

    expect(sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect([...lexicon.forms.keys()]).toEqual(['élan', 'café', 'ab']);
    expect(lexicon.lemmas.get('élan')?.rank).toBe(1);
  });
});
