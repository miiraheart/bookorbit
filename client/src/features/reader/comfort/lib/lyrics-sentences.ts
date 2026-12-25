/** One narrated item of the chapter's overlay: its text target and the sentence it belongs to. */
export interface NarratedItem {
  text: string
  sentence: string | null
}

/** A run of a line's text as printed: a word (or part of one) the voice reads, or the spaces and punctuation around it. */
export interface LyricsToken {
  text: string
  /** The narrated item this text belongs to, or null for text between words. */
  fragment: string | null
  /** The decoded id of that item, to mark the spoken word. */
  id: string | null
  italic: boolean
  bold: boolean
}

/** One sentence of the chapter: its narrated items and where its text lies in the document. */
export interface SentencePiece {
  items: NarratedItem[]
  sentenceId: string | null
  range: Range
  /** Text printed before the first word (an opening quote) when the sentence has no element of its own. */
  head: string
  /** Text printed after the last word (the final punctuation) when the sentence has no element of its own. */
  tail: string
}

export const BLOCKS = 'p, li, blockquote, dd, dt, h1, h2, h3, h4, h5, h6, figcaption, td, th, div, body'
const SKIPPED = new Set(['script', 'style', 'rt', 'rp'])
const ITALIC = new Set(['em', 'i', 'cite'])
const BOLD = new Set(['strong', 'b'])
/** Below this many words per item, an overlay without sentence `<seq>` narrates word by word. */
const WORD_LEVEL_AVERAGE = 2.5
const MAX_WORDS_PER_LINE = 60
const WORD_ENDS_SENTENCE = /[.!?…]["'”’»)\]]*$/u
const GAP_ENDS_SENTENCE = /^[^\p{L}\p{N}]*?[.!?…]["'”’»)\]]*/u
const CLOSING = /^["'”’»)\]]*/u

/** The id part of a SMIL text reference: `chap02.xhtml#s14` gives `s14`. */
export function fragmentId(reference: string | null | undefined): string | null {
  if (!reference) return null
  const hash = reference.indexOf('#')
  const id = hash >= 0 ? reference.slice(hash + 1) : ''
  if (!id) return null
  try {
    return decodeURIComponent(id)
  } catch {
    return id
  }
}

/**
 * The narrated element a reference such as `chapter.xhtml#s%C3%A9` points at in a chapter. With the
 * sections known, a reference to another chapter finds nothing, though an element there has the same id.
 */
export function narratedElementIn(
  doc: Document,
  reference: string | null | undefined,
  sections?: { docSection: number | null | undefined; section: number | null | undefined },
): Element | null {
  if (sections && sections.docSection != null && sections.section != null && sections.docSection !== sections.section) return null
  const id = fragmentId(reference)
  return id ? doc.getElementById(id) : null
}

export function blockOf(node: Node): Element | null {
  const el = node.nodeType === 1 ? (node as Element) : node.parentElement
  return el?.closest(BLOCKS) ?? null
}

interface Located {
  item: NarratedItem
  el: Element
}

function rangeOver(first: Element, last: Element): Range {
  const range = first.ownerDocument.createRange()
  range.setStartBefore(first)
  range.setEndAfter(last)
  return range
}

function contentsOf(el: Element): Range {
  const range = el.ownerDocument.createRange()
  range.selectNodeContents(el)
  return range
}

/** The text printed between `from` and `to`, or from `from` to the end of `block` when `to` is null. */
function textBetween(from: Element, to: Element | null, block: Element): string {
  const range = from.ownerDocument.createRange()
  range.setStartAfter(from)
  if (to) range.setEndBefore(to)
  else range.setEnd(block, block.childNodes.length)
  return range.toString()
}

function textBefore(el: Element, block: Element): string {
  const range = el.ownerDocument.createRange()
  range.setStart(block, 0)
  range.setEndBefore(el)
  return range.toString()
}

/** Consecutive items of one sentence `<seq>`; an item without one is a sentence of its own. */
function bySentenceSeq(doc: Document, located: Located[]): SentencePiece[] {
  const groups: Located[][] = []
  for (const entry of located) {
    const last = groups.at(-1)
    if (last && entry.item.sentence && last[0]!.item.sentence === entry.item.sentence) last.push(entry)
    else groups.push([entry])
  }
  return groups.map((group) => {
    const sentenceId = fragmentId(group[0]!.item.sentence)
    const sentence = sentenceId ? doc.getElementById(sentenceId) : null
    const range = sentence ? contentsOf(sentence) : group.length === 1 ? contentsOf(group[0]!.el) : rangeOver(group[0]!.el, group.at(-1)!.el)
    return { items: group.map((entry) => entry.item), sentenceId, range, head: '', tail: '' }
  })
}

/**
 * Words narrated one by one with no sentence `<seq>`: a sentence ends where its printed text does
 * (the punctuation sits in the word or right after it), at the end of a block, or after `maxWords`.
 */
function byPrintedPunctuation(located: Located[], maxWords: number): SentencePiece[] {
  const pieces: SentencePiece[] = []
  let current: Located[] = []
  let head = located[0] ? textBefore(located[0].el, blockOf(located[0].el)!) : ''
  located.forEach((entry, index) => {
    current.push(entry)
    const block = blockOf(entry.el)!
    const next = located[index + 1]
    const sameBlock = next !== undefined && blockOf(next.el) === block
    const gap = textBetween(entry.el, sameBlock ? next.el : null, block)
    let cut: number | null = null
    if (!sameBlock) cut = gap.length
    else if (WORD_ENDS_SENTENCE.test(entry.el.textContent?.trim() ?? '')) cut = CLOSING.exec(gap)![0].length
    else cut = GAP_ENDS_SENTENCE.exec(gap)?.[0].length ?? (current.length >= maxWords ? 0 : null)
    if (cut === null) return
    pieces.push({
      items: current.map((part) => part.item),
      sentenceId: null,
      range: rangeOver(current[0]!.el, entry.el),
      head,
      tail: gap.slice(0, cut),
    })
    current = []
    head = sameBlock ? gap.slice(cut) : next ? textBefore(next.el, blockOf(next.el)!) : ''
  })
  return pieces
}

/**
 * The chapter's sentences, in narration order, whatever the overlay granularity. A sentence that is
 * only known by its punctuation is cut after `maxWords`, the length of a lyrics line.
 */
export function sentencePieces(doc: Document, items: NarratedItem[], maxWords = MAX_WORDS_PER_LINE): SentencePiece[] {
  const located = items.flatMap((item) => {
    const id = fragmentId(item.text)
    const el = id ? doc.getElementById(id) : null
    return el ? [{ item, el }] : []
  })
  if (located.length === 0) return []
  if (located.some((entry) => entry.item.sentence)) return bySentenceSeq(doc, located)
  const words = located.reduce((sum, entry) => sum + (entry.el.textContent?.trim().split(/\s+/).length ?? 0), 0)
  if (words / located.length <= WORD_LEVEL_AVERAGE) return byPrintedPunctuation(located, maxWords)
  return located.map((entry) => ({ items: [entry.item], sentenceId: null, range: contentsOf(entry.el), head: '', tail: '' }))
}

/**
 * For a chapter narrated word by word: each narrated word's printed sentence, as the words that make it
 * up, so the highlight can light the sentence and not one word. The overlay's own sentences are left
 * out of it: the page asks only for a word whose sentence has no element of its own (none named, or a
 * whole paragraph). Empty for a chapter narrated sentence by sentence.
 */
export function sentenceGroupsIn(doc: Document, items: NarratedItem[]): Map<Element, Element[]> {
  const groups = new Map<Element, Element[]>()
  const untagged = items.map(({ text }) => ({ text, sentence: null }))
  for (const piece of sentencePieces(doc, untagged, Infinity)) {
    const words = piece.items.flatMap((item) => {
      const id = fragmentId(item.text)
      const el = id ? doc.getElementById(id) : null
      return el ? [el] : []
    })
    if (words.length < 2) continue
    for (const word of words) groups.set(word, words)
  }
  return groups
}

/**
 * What the page asks for each narrated word whose sentence has no element of its own (view.js
 * `mediaOverlaySentenceOf`): the words of its printed sentence, worked out once per page document.
 */
export function sentenceGroupHook(narrated: () => { sectionIndex: number; items: NarratedItem[] } | null) {
  const cache = new WeakMap<Document, { items: NarratedItem[]; groups: Map<Element, Element[]> }>()
  return (el: Element, sectionIndex: number): Element[] | null => {
    const chapter = narrated()
    if (!chapter || chapter.sectionIndex !== sectionIndex) return null
    let entry = cache.get(el.ownerDocument)
    if (!entry || entry.items !== chapter.items) {
      entry = { items: chapter.items, groups: sentenceGroupsIn(el.ownerDocument, chapter.items) }
      cache.set(el.ownerDocument, entry)
    }
    return entry.groups.get(el) ?? null
  }
}

function append(tokens: LyricsToken[], token: LyricsToken) {
  const previous = tokens.at(-1)
  let text = token.text.replace(/\s+/g, ' ')
  if (!previous || previous.text.endsWith(' ')) text = text.replace(/^ /, '')
  if (!text) return
  if (previous && previous.fragment === token.fragment && previous.italic === token.italic && previous.bold === token.bold) {
    previous.text += text
    return
  }
  tokens.push({ ...token, text })
}

function plain(text: string): LyricsToken {
  return { text, fragment: null, id: null, italic: false, bold: false }
}

/** The sentence as printed, cut into runs that belong to a narrated word (by id in `words`) or to none. */
export function tokensOf(piece: SentencePiece, words: Map<string, string>): LyricsToken[] {
  const tokens: LyricsToken[] = []
  append(tokens, plain(piece.head))
  const { range } = piece
  const container = range.commonAncestorContainer
  const root = container.nodeType === 1 ? container : container.parentNode!
  const stop = blockOf(root)
  const walker = root.ownerDocument!.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const first = range.startContainer.nodeType === 3 ? range.startContainer : range.startContainer.childNodes[range.startOffset]
  if (first) walker.currentNode = first
  let node: Node | null = first?.nodeType === 3 ? first : first ? walker.nextNode() : null
  let entered = false
  for (; node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) {
      if (entered) break
      continue
    }
    entered = true
    let raw = node.nodeValue ?? ''
    if (node === range.endContainer) raw = raw.slice(0, range.endOffset)
    if (node === range.startContainer) raw = raw.slice(range.startOffset)
    const token = plain(raw)
    let skipped = false
    for (let el = node.parentElement; el; el = el.parentElement) {
      const name = el.localName
      if (SKIPPED.has(name)) skipped = true
      if (token.id === null && el.id && words.has(el.id)) {
        token.id = el.id
        token.fragment = words.get(el.id)!
      }
      if (ITALIC.has(name)) token.italic = true
      if (BOLD.has(name)) token.bold = true
      if (el === stop) break
    }
    if (!skipped) append(tokens, token)
  }
  append(tokens, plain(piece.tail))
  const last = tokens.at(-1)
  if (last) last.text = last.text.replace(/ $/, '')
  return tokens.filter((token) => token.text)
}
