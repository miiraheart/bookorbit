/** Readable labels for Reverso's part of speech and verb forms, and its marked examples. */

import type { WordVerbForm } from '@bookorbit/types'

export type WordLabelKey = string

/** Reverso's dictionary codes; any other code is shown as Reverso wrote it. */
const POS_KEYS: Record<string, WordLabelKey> = {
  v: 'category.verb',
  n: 'category.noun',
  nm: 'category.noun',
  nf: 'category.noun',
  npl: 'category.pluralNoun',
  nmpl: 'category.pluralNoun',
  nfpl: 'category.pluralNoun',
  adj: 'category.adjective',
  adv: 'category.adverb',
  prep: 'category.preposition',
  conj: 'category.conjunction',
  pron: 'category.pronoun',
  art: 'category.article',
  det: 'category.article',
  interj: 'category.interjection',
}

export function posKey(pos: string | null | undefined): WordLabelKey | null {
  if (!pos) return null
  return POS_KEYS[pos.toLowerCase().replace(/[.\s]/g, '')] ?? null
}

/** `Indicatif Imparfait, il/elle`, in Reverso's own French words. */
export function verbFormLine(form: WordVerbForm): string {
  const when = form.mood === form.tense ? form.tense : `${form.mood} ${form.tense}`
  return form.person ? `${when}, ${form.person}` : when
}

export interface ExamplePart {
  text: string
  marked: boolean
}

/** Splits Reverso's `<em>` marks into parts, so examples render as text and never as markup. */
export function exampleParts(html: string): ExamplePart[] {
  const parts: ExamplePart[] = []
  const decode = (text: string) =>
    text
      .replace(/<[^>]*>/g, '')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, '&')
  const re = /<em>([\s\S]*?)<\/em>/gi
  let last = 0
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m.index > last) parts.push({ text: decode(html.slice(last, m.index)), marked: false })
    parts.push({ text: decode(m[1] ?? ''), marked: true })
    last = m.index + m[0].length
  }
  if (last < html.length) parts.push({ text: decode(html.slice(last)), marked: false })
  return parts.filter((p) => p.text)
}

/** Share of the most frequent translation, for the frequency bar. */
export function frequencyShare(count: number, top: number): number {
  if (top <= 0) return 0
  return Math.max(0.04, Math.min(1, count / top))
}
