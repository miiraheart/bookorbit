import { blockOf } from './lyrics-sentences'
import { READ_ALONG_SENTENCE_CLASS, SENTENCE_PAINTED_ATTRIBUTE, type SentenceMark } from './narration-highlight'

type Box = { left: number; top: number; right: number; bottom: number }
/** The drawing layer the page engine keeps over a chapter, redrawn by it whenever the chapter is laid out again. */
export interface PageLayer {
  add: (key: string, range: Range, draw: (rects: Iterable<Box>) => Element, options: { decorative: boolean }) => void
  remove: (key: string) => void
}
type HighlightWindow = Window & {
  CSS?: { highlights?: Map<string, unknown> }
  Highlight?: new (...ranges: Range[]) => unknown
}

const LAYER_KEY = 'bo-read-along-sentence'
const SVG = 'http://www.w3.org/2000/svg'
/** What is printed against the first word of a sentence (an opening quote or dash) and after its last one. */
const OPENING = /(?:[“”„"'‘‚«»‹([¿¡][\u00A0\u202F]?|[–—-][\u00A0\u202F ]?)+$/u
const ENDING = /^[^\p{L}\p{N}]*/u
/** Boxes this close touch: a larger gap on the same line is another column or page. */
const TOUCHING_PX = 2

function textBeside(el: Element, block: Element, forward: boolean): Text[] {
  const walker = el.ownerDocument.createTreeWalker(block, NodeFilter.SHOW_TEXT)
  walker.currentNode = el
  const nodes: Text[] = []
  for (let node = forward ? walker.nextNode() : walker.previousNode(); node; node = forward ? walker.nextNode() : walker.previousNode()) {
    if (!el.contains(node)) nodes.push(node as Text)
  }
  return nodes
}

function placeAt(nodes: Text[], count: number, forward: boolean): { node: Text; offset: number } | null {
  let left = count
  for (const node of nodes) {
    if (left <= node.length) return { node, offset: forward ? left : node.length - left }
    left -= node.length
  }
  return null
}

/** A printed sentence with the punctuation around it, which no narrated word holds. */
export function printedRange(words: Element[]): Range {
  const first = words[0]!
  const last = words.at(-1)!
  const range = first.ownerDocument.createRange()
  range.setStartBefore(first)
  range.setEndAfter(last)
  const before = textBeside(first, blockOf(first) ?? first, false)
  const opening =
    OPENING.exec(
      before
        .map((node) => node.data)
        .reverse()
        .join(''),
    )?.[0].length ?? 0
  const start = opening ? placeAt(before, opening, false) : null
  if (start) range.setStart(start.node, start.offset)
  const after = textBeside(last, blockOf(last) ?? last, true)
  const ending = ENDING.exec(after.map((node) => node.data).join(''))![0].trimEnd().length
  const end = ending ? placeAt(after, ending, true) : null
  if (end) range.setEnd(end.node, end.offset)
  return range
}

/** The parts of a sentence no word holds: the spaces and punctuation around and between its words. */
function betweenWords(range: Range, words: Element[]): Range[] {
  const parts: Range[] = []
  for (let i = 0; i <= words.length; i++) {
    const part = range.cloneRange()
    if (i > 0) part.setStartAfter(words[i - 1]!)
    if (i < words.length) part.setEndBefore(words[i]!)
    if (!part.collapsed) parts.push(part)
  }
  return parts
}

/** One box for each line of the sentence in each column, out of the many its words and spaces give. */
export function lineBoxes(rects: Iterable<Box>, vertical: boolean): Box[] {
  const [from, to, near, far] = vertical ? (['top', 'bottom', 'left', 'right'] as const) : (['left', 'right', 'top', 'bottom'] as const)
  const lines: Box[] = []
  const boxes = Array.from(rects, ({ left, top, right, bottom }) => ({ left, top, right, bottom }))
    .filter((box) => box.right > box.left && box.bottom > box.top)
    .sort((a, b) => a[from] - b[from])
  for (const box of boxes) {
    const line = lines.find((other) => {
      const shared = Math.min(other[far], box[far]) - Math.max(other[near], box[near])
      return shared > Math.min(other[far] - other[near], box[far] - box[near]) / 2 && box[from] - other[to] <= TOUCHING_PX
    })
    if (!line) lines.push(box)
    else {
      line[to] = Math.max(line[to], box[to])
      line[near] = Math.min(line[near], box[near])
      line[far] = Math.max(line[far], box[far])
    }
  }
  return lines
}

function shape(name: 'rect' | 'line', attributes: Record<string, string | number>): Element {
  const element = document.createElementNS(SVG, name)
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value))
  return element
}

/** Draws the lines of a sentence as the same style draws a sentence the book tags (narration-highlight.ts). */
function drawLines(kind: 'underline' | 'outline' | 'dotted', color: string, boxes: Box[], writingMode: string, em: number): Element {
  const group = document.createElementNS(SVG, 'g')
  group.setAttribute('fill', 'none')
  group.setAttribute('stroke', color)
  for (const { left, top, right, bottom } of boxes) {
    if (kind === 'outline') {
      const out = 0.16 * em
      group.append(
        shape('rect', {
          x: left - out,
          y: top - out,
          width: right - left + 2 * out,
          height: bottom - top + 2 * out,
          rx: 0.2 * em,
          'stroke-width': 0.12 * em,
        }),
      )
      continue
    }
    const width = (kind === 'dotted' ? 0.08 : 0.14) * em
    const [x1, y1, x2, y2] =
      writingMode === 'horizontal-tb'
        ? [left, bottom, right, bottom]
        : writingMode.endsWith('-lr')
          ? [right, top, right, bottom]
          : [left, top, left, bottom]
    const dots = kind === 'dotted' ? { 'stroke-dasharray': `${width} ${width}` } : {}
    group.append(shape('line', { x1, y1, x2, y2, 'stroke-width': width, ...dots }))
  }
  return group
}

/**
 * Lights a printed sentence in one piece: a book that tags no sentences has no element around one, so
 * marking its words alone leaves the spaces and the full stop out. Nothing is added to the chapter.
 * The browser's highlight registry paints fill and weight; it draws no line under a space, so lines go
 * on the page engine's own layer. Where either is missing the marked words stay lit one by one.
 */
export function createSentencePaint(options: { mark: () => SentenceMark | null; layerOf: (doc: Document) => PageLayer | null }) {
  let words: Element[] = []

  function erase() {
    const doc = words[0]?.ownerDocument
    if (!doc) return
    for (const word of words) word.removeAttribute(SENTENCE_PAINTED_ATTRIBUTE)
    ;(doc.defaultView as HighlightWindow | null)?.CSS?.highlights?.delete(READ_ALONG_SENTENCE_CLASS)
    options.layerOf(doc)?.remove(LAYER_KEY)
  }

  function paint() {
    const doc = words[0]?.ownerDocument
    const view = doc?.defaultView as HighlightWindow | null | undefined
    const mark = options.mark()
    if (!doc || !view || !mark || !words.every((word) => word.isConnected)) return
    const range = printedRange(words)
    if (mark.kind === 'fill' || mark.kind === 'bold') {
      const highlights = view.CSS?.highlights
      if (!highlights || !view.Highlight) return
      highlights.set(READ_ALONG_SENTENCE_CLASS, new view.Highlight(...(mark.kind === 'bold' ? betweenWords(range, words) : [range])))
      if (mark.kind === 'bold') return
    } else {
      const layer = options.layerOf(doc)
      if (!layer) return
      const { kind, color } = mark
      const word = words[0]!
      const draw = (rects: Iterable<Box>) => {
        const { writingMode, fontSize } = view.getComputedStyle(word)
        const mode = writingMode || 'horizontal-tb'
        return drawLines(kind, color, lineBoxes(rects, mode !== 'horizontal-tb'), mode, Number.parseFloat(fontSize) || 16)
      }
      layer.add(LAYER_KEY, range, draw, { decorative: true })
    }
    for (const each of words) each.setAttribute(SENTENCE_PAINTED_ATTRIBUTE, '')
  }

  return {
    show(next: Element[]) {
      erase()
      words = next
      paint()
    },
    hide() {
      erase()
      words = []
    },
    /** After the colours, the style or the chapter's text changed. */
    refresh() {
      erase()
      paint()
    },
  }
}
