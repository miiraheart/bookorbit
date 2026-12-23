import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

/** The columns the measurer reads, where Lexique 3.83 has them: a file without them is another list. */
export function isLexiqueHeader(columns: readonly string[]): boolean {
  return columns[0] === 'ortho' && columns[2] === 'lemme' && columns[7] === 'freqlemlivres';
}

/** A word list as the measurer uses it: each form's lemma, and each lemma's frequency and rank (1 the most frequent). */
export interface BuiltLexicon {
  forms: Map<string, string>;
  lemmas: Map<string, { freq: number; rank: number }>;
}

const PYTHON_NUMBER = /^[+-]?(?:\d(?:_?\d)*(?:\.(?:\d(?:_?\d)*)?)?|\.\d(?:_?\d)*)(?:[eE][+-]?\d(?:_?\d)*)?$/;
const PYTHON_SPECIAL = /^[+-]?(?:inf|infinity|nan)$/i;
const UNDECODABLE = /�/g;

/** Python's `float(text)`, with 0 for what it refuses (the measuring script reads a bad frequency as 0). */
export function pythonFloat(text: string): number {
  const value = text.trim();
  if (PYTHON_NUMBER.test(value)) return Number(value.replace(/_/g, ''));
  if (PYTHON_SPECIAL.test(value)) {
    const negative = value.startsWith('-');
    if (/nan/i.test(value)) return NaN;
    return negative ? -Infinity : Infinity;
  }
  return 0;
}

/**
 * Builds the word list exactly as `book-level.py`'s `load_lex` does, so levels measured here match the
 * ones measured there: the first line is a header; a row needs ten columns; form (column 0) and lemma
 * (column 2) are lowercased; the frequency is `freqlemlivres` (column 7). A form keeps the row with the
 * highest frequency, the first on a tie; a lemma keeps its highest frequency. Ranks follow frequency,
 * ties in the order lemmas first appear.
 */
export class LexiconBuilder {
  private header = true;
  /** The first line's columns, so a reader can tell a Lexique file from another TSV. */
  headerColumns: string[] = [];
  private readonly forms = new Map<string, string>();
  private readonly best = new Map<string, number>();
  private readonly lemmaFreq = new Map<string, number>();

  add(line: string): void {
    if (this.header) {
      this.header = false;
      this.headerColumns = line.split('\t');
      return;
    }
    const columns = line.split('\t');
    if (columns.length < 10) return;
    const form = columns[0]!.toLowerCase();
    const lemma = columns[2]!.toLowerCase();
    const freq = columns[7] ? pythonFloat(columns[7]) : 0;
    const best = this.best.get(form);
    if (best === undefined || freq > best) {
      this.best.set(form, freq);
      this.forms.set(form, lemma);
    }
    const lemmaFreq = this.lemmaFreq.get(lemma);
    if (lemmaFreq === undefined || freq > lemmaFreq) this.lemmaFreq.set(lemma, freq);
  }

  result(): BuiltLexicon {
    // Array.prototype.sort is stable, as Python's sorted is: ties keep the order lemmas first appeared in.
    const order = [...this.lemmaFreq.entries()].sort((a, b) => b[1] - a[1]);
    return { forms: this.forms, lemmas: new Map(order.map(([lemma, freq], index) => [lemma, { freq, rank: index + 1 }])) };
  }
}

/**
 * Reads a word list file in one pass: its SHA-256 over the bytes as stored, and the list built from its
 * lines. Like Python's text mode, every line ending counts (\n, \r\n, \r) and bytes that are not UTF-8 are dropped.
 */
export async function readLexiconFile(path: string, signal?: AbortSignal): Promise<{ sha256: string; lexicon: BuiltLexicon; header: string[] }> {
  const hash = createHash('sha256');
  const decoder = new TextDecoder('utf-8');
  const builder = new LexiconBuilder();
  let pending = '';
  const take = (text: string, final: boolean) => {
    pending += text.replace(UNDECODABLE, '');
    let start = 0;
    for (let i = 0; i < pending.length; i++) {
      const char = pending[i];
      if (char === '\n') {
        builder.add(pending.slice(start, i));
        start = i + 1;
      } else if (char === '\r') {
        // A \r at the end of a chunk may be the first half of \r\n: it waits for the next chunk.
        if (i + 1 === pending.length && !final) break;
        builder.add(pending.slice(start, i));
        if (pending[i + 1] === '\n') i++;
        start = i + 1;
      }
    }
    pending = pending.slice(start);
    if (final && pending !== '') builder.add(pending);
  };
  for await (const chunk of createReadStream(path, { signal })) {
    hash.update(chunk as Buffer);
    take(decoder.decode(chunk as Buffer, { stream: true }), false);
  }
  take(decoder.decode(), true);
  return { sha256: hash.digest('hex'), lexicon: builder.result(), header: builder.headerColumns };
}
