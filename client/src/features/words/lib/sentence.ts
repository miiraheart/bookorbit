/** Reading a selected word's sentence and its narration fragment out of a chapter document. */

const BLOCKS = 'p, li, blockquote, dd, dt, h1, h2, h3, h4, h5, h6, figcaption, td, th, div, section, body'
export const MAX_SENTENCE_LENGTH = 1200

export interface WordContext {
  word: string
  sentence: string
  /** Character index of the word in the sentence. */
  wordPos: number
  /** `#id` of the nearest element with an id around the word: the narrated sentence when the book has one. */
  fragment: string | null
}

function elementOf(node: Node): Element | null {
  return node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement
}

/** Splits text into sentences with their start offsets, using the browser's French rules. */
export function sentencesOf(text: string, locale = 'fr'): { text: string; start: number }[] {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const segmenter = new Intl.Segmenter(locale, { granularity: 'sentence' })
    return Array.from(segmenter.segment(text), (s) => ({ text: s.segment, start: s.index }))
  }
  const out: { text: string; start: number }[] = []
  const re = /[^.!?…]+[.!?…]*["»”’)]*\s*/g
  for (let m = re.exec(text); m; m = re.exec(text)) out.push({ text: m[0], start: m.index })
  return out.length ? out : [{ text, start: 0 }]
}

/** The text offset of a range start inside an element. */
function offsetIn(block: Element, range: Range): number {
  const before = block.ownerDocument.createRange()
  before.selectNodeContents(block)
  before.setEnd(range.startContainer, range.startOffset)
  return before.toString().length
}

/** The selected word or phrase, the sentence around it, its position there, and its narration fragment. */
export function wordContext(range: Range): WordContext | null {
  const word = range.toString().replace(/\s+/g, ' ').trim()
  if (!word) return null
  const start = elementOf(range.startContainer)
  const block = start?.closest(BLOCKS) ?? start
  if (!block) return { word, sentence: word, wordPos: 0, fragment: null }

  const text = block.textContent ?? ''
  const at = offsetIn(block, range)
  const leading = range.toString().length - range.toString().trimStart().length
  const sentences = sentencesOf(text)
  const found = sentences.find((s) => at + leading >= s.start && at + leading < s.start + s.text.length) ?? { text, start: 0 }
  const raw = found.text
  const sentence = raw.replace(/\s+/g, ' ').trim().slice(0, MAX_SENTENCE_LENGTH)
  const inSentence = raw.slice(0, Math.max(0, at + leading - found.start))
  const wordPos = Math.min(sentence.length, inSentence.replace(/\s+/g, ' ').trimStart().length)

  let fragment: string | null = null
  for (let el: Element | null = start; el && el !== block.parentElement; el = el.parentElement) {
    if (el.id) {
      fragment = `#${el.id}`
      break
    }
  }
  return { word, sentence, wordPos, fragment }
}

const WORD_CHARS = /[\p{L}\p{M}'’-]/u

/** The word under a point, for double-tap on touch screens where no selection is made. */
export function wordRangeAt(doc: Document, x: number, y: number): Range | null {
  const caret = (
    doc as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null }
  ).caretPositionFromPoint?.(x, y)
  const legacy = caret ? null : doc.caretRangeFromPoint?.(x, y)
  const node = caret?.offsetNode ?? legacy?.startContainer
  const offset = caret?.offset ?? legacy?.startOffset ?? 0
  if (!node || node.nodeType !== Node.TEXT_NODE) return null
  const text = node.textContent ?? ''
  let from = offset
  let to = offset
  while (from > 0 && WORD_CHARS.test(text[from - 1]!)) from--
  while (to < text.length && WORD_CHARS.test(text[to]!)) to++
  if (to <= from) return null
  const range = doc.createRange()
  range.setStart(node, from)
  range.setEnd(node, to)
  return range
}
