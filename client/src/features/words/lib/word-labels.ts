/** Readable labels for Lexique's categories and verb codes, and Reverso's marked examples. */

export type WordLabelKey = string

const CATEGORY_KEYS: Record<string, WordLabelKey> = {
  VER: 'category.verb',
  AUX: 'category.auxiliary',
  NOM: 'category.noun',
  ADJ: 'category.adjective',
  ADV: 'category.adverb',
  PRE: 'category.preposition',
  CON: 'category.conjunction',
  PRO: 'category.pronoun',
  ART: 'category.article',
  ONO: 'category.interjection',
}

const MOODS: Record<string, WordLabelKey> = { ind: 'mood.ind', sub: 'mood.sub', cnd: 'mood.cnd', imp: 'mood.imp', inf: 'mood.inf', par: 'mood.par' }
const TENSES: Record<string, WordLabelKey> = { pre: 'tense.pre', imp: 'tense.imp', pas: 'tense.pas', fut: 'tense.fut' }

export function categoryKey(category: string | null | undefined): WordLabelKey | null {
  if (!category) return null
  return CATEGORY_KEYS[category.split(':')[0] ?? ''] ?? null
}

export interface VerbFormLabel {
  mood: WordLabelKey | null
  tense: WordLabelKey | null
  /** e.g. `3s`: third person singular. */
  person: string | null
}

/** `ind:pas:3s` is indicatif, passé simple, 3rd person singular. */
export function verbFormLabel(code: string): VerbFormLabel {
  const [mood, tense, person] = code.split(':')
  return {
    mood: (mood && MOODS[mood]) || null,
    tense: (tense && TENSES[tense]) || null,
    person: person && /^[123][sp]$/.test(person) ? person : null,
  }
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
