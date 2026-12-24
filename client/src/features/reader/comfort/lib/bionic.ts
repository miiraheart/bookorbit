/**
 * Bionic-style emphasis: the first part of each word is wrapped in a bold element in the rendered
 * chapter only. The wrappers carry `data-bo-inert`, which the location code skips, so saved
 * positions, bookmarks and highlights stay the same with the emphasis on or off.
 */
export const BIONIC_CLASS = 'bo-bionic'
export const INERT_ATTRIBUTE = 'data-bo-inert'
const APPLIED_ATTRIBUTE = 'data-bo-bionic'
const SKIPPED_TAGS = new Set(['script', 'style', 'pre', 'code', 'kbd', 'samp', 'textarea', 'rt', 'rp', 'svg', 'math', 'title', 'head'])
/**
 * A word: letters with their marks, soft hyphens and joiners, which never end it. An apostrophe
 * between letters (isn't, l'homme) keeps the word whole, so its end is never bolded as a second word.
 */
const WORD = /\p{L}[\p{L}\p{M}\u00AD\u200C\u200D]*(?:['\u2019]\p{L}[\p{L}\p{M}\u00AD\u200C\u200D]*)*/gu
/** Inside a word but not letters: never counted when sizing the bold head. */
const NOT_COUNTED = new Set(['\u00AD', "'", '\u2019'])
/** Scripts written without spaces, or with joined letters a bold cut would break: a word with any of them is left as it is. */
const UNSPLIT_SCRIPT =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Tibetan}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Nko}\p{Script=Mongolian}]/u
/** A letter with the marks that follow it, the unit a bold cut never splits. */
const LETTER = /\P{M}\p{M}*/gu

/** How many leading letters of a word to embolden. */
export function bionicLength(length: number): number {
  if (length <= 1) return length
  if (length <= 3) return 1
  if (length === 4) return 2
  return Math.ceil(length * 0.4)
}

/** Where the bold head of a word ends, in code units: whole letters with their accents, soft hyphens and apostrophes not counted. */
function headEnd(word: string): number {
  const letters = Array.from(word.matchAll(LETTER), (match) => ({ segment: match[0], index: match.index })).filter(
    ({ segment }) => !NOT_COUNTED.has(segment),
  )
  const bold = bionicLength(letters.length)
  if (bold >= letters.length) return word.length
  const last = letters[bold - 1]!
  return last.index + last.segment.length
}

/** A piece of text cut the way the page bolds word starts: the bold heads, and the text between them. */
export function bionicParts(text: string): { text: string; bold: boolean }[] {
  const parts: { text: string; bold: boolean }[] = []
  const push = (piece: string, bold: boolean) => {
    if (!piece) return
    const last = parts.at(-1)
    if (last && last.bold === bold && !bold) last.text += piece
    else parts.push({ text: piece, bold })
  }
  let cursor = 0
  for (const match of text.matchAll(WORD)) {
    const start = match.index ?? 0
    const word = match[0]
    if (UNSPLIT_SCRIPT.test(word)) continue
    push(text.slice(cursor, start), false)
    const end = headEnd(word)
    push(word.slice(0, end), true)
    push(word.slice(end), false)
    cursor = start + word.length
  }
  push(text.slice(cursor), false)
  return parts
}

/** An element whose text the page never cuts into bold word starts (code, keyboard text, and so on). */
export function keepsWordsWhole(el: Element): boolean {
  return SKIPPED_TAGS.has(el.localName.toLowerCase()) || el.hasAttribute(INERT_ATTRIBUTE)
}

function isSkipped(node: Node): boolean {
  for (let el = node.parentElement; el; el = el.parentElement) {
    if (keepsWordsWhole(el)) return true
  }
  return false
}

function transformText(doc: Document, node: Text): boolean {
  const text = node.data
  WORD.lastIndex = 0
  if (!WORD.test(text)) return false
  WORD.lastIndex = 0
  const fragment = doc.createDocumentFragment()
  let cursor = 0
  for (const match of text.matchAll(WORD)) {
    const start = match.index ?? 0
    const word = match[0]
    if (UNSPLIT_SCRIPT.test(word)) continue
    const bold = headEnd(word)
    if (start > cursor) fragment.append(doc.createTextNode(text.slice(cursor, start)))
    const head = doc.createElement('b')
    head.className = BIONIC_CLASS
    head.setAttribute(INERT_ATTRIBUTE, '')
    head.textContent = word.slice(0, bold)
    fragment.append(head)
    if (bold < word.length) fragment.append(doc.createTextNode(word.slice(bold)))
    cursor = start + word.length
  }
  if (cursor === 0) return false
  if (cursor < text.length) fragment.append(doc.createTextNode(text.slice(cursor)))
  node.replaceWith(fragment)
  return true
}

export function applyBionic(doc: Document): number {
  const body = doc.body
  if (!body || doc.documentElement.hasAttribute(APPLIED_ATTRIBUTE)) return 0
  doc.documentElement.setAttribute(APPLIED_ATTRIBUTE, '')
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!isSkipped(node)) nodes.push(node as Text)
  }
  let changed = 0
  for (const node of nodes) if (transformText(doc, node)) changed++
  return changed
}

export function removeBionic(doc: Document): boolean {
  if (!doc.documentElement.hasAttribute(APPLIED_ATTRIBUTE)) return false
  doc.documentElement.removeAttribute(APPLIED_ATTRIBUTE)
  const parents = new Set<Node>()
  for (const el of Array.from(doc.querySelectorAll(`b.${BIONIC_CLASS}[${INERT_ATTRIBUTE}]`))) {
    if (el.parentNode) parents.add(el.parentNode)
    el.replaceWith(doc.createTextNode(el.textContent ?? ''))
  }
  for (const parent of parents) parent.normalize()
  return true
}
