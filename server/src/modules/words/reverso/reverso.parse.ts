/*
 * Reverso response parsing.
 *
 * The TranslateWord and TranslateSegment shapes follow Overmiind/ReversoAPI
 * (https://github.com/Overmiind/ReversoAPI), and the conjugation table reading follows the idea of
 * s0ftik3/reverso-api (https://github.com/s0ftik3/reverso-api). Both are under the MIT License:
 *
 *   Permission is hereby granted, free of charge, to any person obtaining a copy of this software
 *   and associated documentation files (the "Software"), to deal in the Software without
 *   restriction, including without limitation the rights to use, copy, modify, merge, publish,
 *   distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
 *   Software is furnished to do so, subject to the following conditions: The above copyright
 *   notice and this permission notice shall be included in all copies or substantial portions of
 *   the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.
 *
 * This is a port of the logic, not a copy of either code base.
 */
import { load } from 'cheerio';
import type { WordConjugation, WordConjugationTense, WordExample, WordTranslation, WordVerbForm } from '@bookorbit/types';

export const MAX_TRANSLATIONS = 6;
export const MAX_EXAMPLES = 4;

export class ReversoReplyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReversoReplyError';
  }
}

interface RawContext {
  source?: unknown;
  target?: unknown;
}

interface RawTranslation {
  translation?: unknown;
  count?: unknown;
  pos?: unknown;
  isGrayed?: unknown;
  contexts?: unknown;
}

/** One dictionary block of a reply: the form as written, or one of its base forms (headwords). */
export interface ParsedEntry {
  headword: string;
  isBaseForm: boolean;
  /** The first part of speech Reverso gives in the block, e.g. `npl`, `n`, `v`. */
  pos: string | null;
  translations: WordTranslation[];
}

export interface ParsedTranslation {
  translations: WordTranslation[];
  examples: WordExample[];
  /** Part of speech of the form as written (the first block), not of its base forms. */
  pos: string | null;
  entries?: ParsedEntry[];
}

/** Keeps only Reverso's own `<em>` marks; every other tag in an example is dropped as text. */
export function cleanExample(html: string): string {
  return html
    .replace(/<(?!\/?em>)[^>]*>/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isUsableTranslation(raw: RawTranslation): boolean {
  const text = typeof raw.translation === 'string' ? raw.translation.trim() : '';
  return text.length > 0 && text !== '...' && raw.isGrayed !== true;
}

/**
 * Reads a TranslateWord or TranslateSegment reply. A reply that says it failed, or that has no
 * source block, is an error: the caller treats it as Reverso being unavailable.
 */
export function parseTranslation(json: unknown, options: { emptyIsAnswer?: boolean } = {}): ParsedTranslation {
  if (!json || typeof json !== 'object') throw new ReversoReplyError('Reverso sent no JSON object');
  const reply = json as { success?: unknown; error?: unknown; sources?: unknown };
  // TranslateSegment says success:false, error:false when it simply has nothing for the sentence.
  const empty = options.emptyIsAnswer && reply.success === false && reply.error === false && Array.isArray(reply.sources);
  if (!empty && (reply.success === false || reply.error === true)) throw new ReversoReplyError('Reverso reported a failure');
  if (!Array.isArray(reply.sources)) throw new ReversoReplyError('Reverso sent no sources');

  const translations: WordTranslation[] = [];
  const examples: WordExample[] = [];
  const seen = new Set<string>();
  const entries: ParsedEntry[] = [];
  for (const source of reply.sources as { translations?: unknown; source?: unknown; isBaseForm?: unknown }[]) {
    if (!Array.isArray(source?.translations)) continue;
    const fromSource: WordTranslation[] = [];
    for (const raw of source.translations as RawTranslation[]) {
      const contexts = Array.isArray(raw.contexts) ? (raw.contexts as RawContext[]) : [];
      for (const context of contexts) {
        if (examples.length >= MAX_EXAMPLES) break;
        if (typeof context.source !== 'string' || typeof context.target !== 'string') continue;
        const example = { source: cleanExample(context.source), target: cleanExample(context.target) };
        if (example.source && example.target && !examples.some((e) => e.source === example.source)) examples.push(example);
      }
      if (!isUsableTranslation(raw)) continue;
      const text = (raw.translation as string).trim();
      if (fromSource.some((t) => t.text.toLowerCase() === text.toLowerCase())) continue;
      fromSource.push({
        text,
        count: typeof raw.count === 'number' && Number.isFinite(raw.count) ? raw.count : 0,
        pos: typeof raw.pos === 'string' && raw.pos.trim() ? raw.pos.trim() : null,
      });
    }
    // The first source is the form as written; later ones (its base form) come after it.
    fromSource.sort((a, b) => b.count - a.count);
    // Each block keeps all its translations (a headword's own list); the merged list has each once.
    for (const t of fromSource) {
      if (seen.has(t.text.toLowerCase())) continue;
      seen.add(t.text.toLowerCase());
      translations.push(t);
    }
    const rawPos = (source.translations as RawTranslation[]).map((t) => (typeof t.pos === 'string' ? t.pos.trim() : '')).find(Boolean);
    entries.push({
      headword: typeof source.source === 'string' ? source.source.trim() : '',
      isBaseForm: source.isBaseForm === true,
      pos: rawPos || null,
      translations: fromSource,
    });
  }
  return { translations: translations.slice(0, MAX_TRANSLATIONS), examples, pos: entries[0]?.pos ?? null, entries };
}

/**
 * Reads the conjugator page. Reverso resolves an inflected form to its infinitive on the page
 * itself (`rendit` gives the table of `rendre`), named in `#ch_lblVerb`.
 */
export function parseConjugation(html: string): WordConjugation {
  const $ = load(html);
  const infinitive = $('#ch_lblVerb').first().text().trim();
  const tenses: WordConjugationTense[] = [];
  $('.blue-box-wrap').each((_, box) => {
    const title = ($(box).attr('mobile-title') ?? '').trim();
    const tense = $(box).children('p').first().text().trim();
    const forms = $(box)
      .find('ul.wrap-verbs-listing > li')
      .map((__, li) => $(li).text().replace(/\s+/g, ' ').trim())
      .get()
      .filter(Boolean);
    if (!tense || forms.length === 0) return;
    const mood = title && title.endsWith(tense) ? title.slice(0, title.length - tense.length).trim() : title;
    tenses.push({ mood: mood || tense, tense, forms });
  });
  if (!infinitive || tenses.length === 0) throw new ReversoReplyError('The conjugator page has no table');
  return { infinitive, tenses };
}

export function normalizeWord(word: string): string {
  return word
    .trim()
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'");
}

/** A table entry like `il/elle chuchotait` or `j'ai rendu`: the verb form is its last word. */
function splitForm(entry: string): { person: string | null; form: string } {
  const words = entry.trim().split(/\s+/);
  const last = normalizeWord(words.at(-1) ?? '').replace(/^(?:j|qu)'/, '');
  const person = words.slice(0, -1).join(' ').trim();
  return { person: person || null, form: last };
}

/** Every written form in the table, for underlining a saved verb wherever it appears. */
export function conjugatedForms(conjugation: WordConjugation): string[] {
  const forms = new Set<string>([normalizeWord(conjugation.infinitive)]);
  for (const tense of conjugation.tenses) for (const entry of tense.forms) forms.add(splitForm(entry).form);
  return [...forms];
}

/**
 * Where the word sits in the table. Empty when the word is not one of its forms: Reverso's
 * conjugator also answers for nouns with the nearest verb (`maison` gives `mailler`), and such a
 * page says nothing about the word.
 */
export function verbFormsOf(conjugation: WordConjugation, word: string): WordVerbForm[] {
  const target = normalizeWord(word);
  const found = new Map<string, WordVerbForm>();
  const add = (form: WordVerbForm) => found.set(`${form.mood}|${form.tense}|${form.person ?? ''}`, form);
  if (target === normalizeWord(conjugation.infinitive)) add({ mood: 'Infinitif', tense: 'Présent', person: null });
  for (const tense of conjugation.tenses) {
    for (const entry of tense.forms) {
      const { person, form } = splitForm(entry);
      if (form === target) add({ mood: tense.mood, tense: tense.tense, person });
    }
  }
  return [...found.values()];
}
