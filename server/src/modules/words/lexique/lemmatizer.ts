import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { WordLemma } from '@bookorbit/types';

/** Shipped with the server (CC BY-SA 4.0, see assets/lexique/LICENSE.md). */
export const LEXIQUE_ASSET = 'assets/lexique/fr-forms.tsv.gz';

interface Reading {
  lemma: string;
  category: string;
  verbForms: string[];
  frequency: number;
}

/** Lexique categories that make a word a verb whose infinitive the conjugator knows. */
const VERB_CATEGORIES = new Set(['VER', 'AUX']);

export function normalizeForm(word: string): string {
  return word.trim().toLowerCase().replace(/[’‘]/g, "'");
}

/**
 * French form to lemma, offline. `rendit` gives `rendre` (VER, ind:pas:3s). Readings are kept in
 * order of frequency, so the first is the likely one; the popup shows them all.
 */
export class Lemmatizer {
  private forms: Map<string, Reading[]> | null = null;
  private readonly byLemma = new Map<string, string[]>();

  constructor(private readonly load: () => string = () => gunzipSync(readFileSync(resolve(process.cwd(), LEXIQUE_ASSET))).toString('utf8')) {}

  lemmas(word: string): WordLemma[] {
    const readings = this.table().get(normalizeForm(word)) ?? this.table().get(normalizeForm(word).replace(/^(l|d|j|m|t|s|n|qu|c)'/, '')) ?? [];
    return readings.map(({ lemma, category, verbForms }) => ({ lemma, category, verbForms }));
  }

  /** The infinitive to conjugate: the first verb reading's lemma, or none for a word that is no verb. */
  infinitive(lemmas: WordLemma[]): string | null {
    return lemmas.find((reading) => reading.category && VERB_CATEGORIES.has(reading.category))?.lemma ?? null;
  }

  /** Every written form of a lemma, so later occurrences can be found whatever their ending. */
  formsOf(lemma: string): string[] {
    const target = normalizeForm(lemma);
    this.table();
    return this.byLemma.get(target) ?? [target];
  }

  private table(): Map<string, Reading[]> {
    if (this.forms) return this.forms;
    const forms = new Map<string, Reading[]>();
    for (const line of this.load().split('\n')) {
      if (!line || line.startsWith('#')) continue;
      const [form, lemma, category, verbs, frequency] = line.split('\t');
      if (!form || !lemma) continue;
      const list = forms.get(form) ?? [];
      list.push({
        lemma,
        category: category ?? '',
        verbForms: (verbs ?? '').split(';').filter(Boolean),
        frequency: Number(frequency) || 0,
      });
      forms.set(form, list);
      const known = this.byLemma.get(lemma) ?? [];
      if (!known.includes(form)) known.push(form);
      this.byLemma.set(lemma, known);
    }
    this.forms = forms;
    return forms;
  }
}
