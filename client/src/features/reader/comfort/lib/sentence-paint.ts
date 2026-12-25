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
const OPENING = /(?:[“”„"'‘‚«»‹([¿¡][\u00A0\u202F]?|[\u2013\u2014-][\u00A0\u202F ]?)+$/u
const ENDING = /^(?:\s*[.,;:!?…)\]}»”’›]|[^\p{L}\p{N}\s“„‚‘«‹([¿¡])*/u
const LOOKAROUND = 16
/** How far below the text box the browser draws an underline offset by 0.2em, in em. */
const UNDERLINE_DROP = 0.1
/** A box this many times the usual height is a drop cap or a picture, which would join the lines beside it into one. */
const TALL = 1.5
/** Boxes this close touch: a larger gap on the same line is another column or page. */
const TOUCHING_PX = 2

/** The text right beside a word in its block, up to a line break: enough of it for any run of quotes, dashes and marks. */
function textBeside(el: Element, block: Element, forward: boolean): Text[] {
  const walker = el.ownerDocument.createTreeWalker(block, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  walker.currentNode = el
  const step = () => (forward ? walker.nextNode() : walker.previousNode())
  const nodes: Text[] = []
  let length = 0
  for (let node = step(); node && length < LOOKAROUND; node = step()) {
    if (el.contains(node)) continue
    if (node.nodeName.toLowerCase() === 'br') break
    if (node.nodeType !== Node.TEXT_NODE) continue
    nodes.push(node as Text)
    length += (node as Text).length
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
  const ending = ENDING.exec(after.map((node) => node.data).join(''))![0].length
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
  const usual = boxes.map((box) => box[far] - box[near]).sort((a, b) => a - b)[Math.floor(boxes.length / 2)] ?? 0
  for (const box of boxes) {
    if (box[far] - box[near] > usual * TALL) continue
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
function drawLines(kind: NonNullable<SentenceMark['line']>['kind'], color: string, boxes: Box[], writingMode: string, em: number): Element {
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
    const out = kind === 'underline' ? UNDERLINE_DROP * em : 0
    // An underline is on the left of vertical text whichever way its lines run; a block end is not.
    const onRight = kind === 'dotted' && writingMode.endsWith('-lr')
    const [x1, y1, x2, y2] =
      writingMode === 'horizontal-tb'
        ? [left, bottom + out, right, bottom + out]
        : onRight
          ? [right, top, right, bottom]
          : [left - out, top, left - out, bottom]
    const dots: Record<string, string> = kind === 'dotted' ? { 'stroke-dasharray': `${width} ${width}` } : {}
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
    const highlights = view.CSS?.highlights
    const layer = mark.line && options.layerOf(doc)
    if ((mark.rule && (!highlights || !view.Highlight)) || (mark.line && !layer)) return
    const range = printedRange(words)
    if (mark.rule) highlights!.set(READ_ALONG_SENTENCE_CLASS, new view.Highlight!(...(mark.rule === 'weight' ? betweenWords(range, words) : [range])))
    if (mark.line) {
      const { kind, color } = mark.line
      const word = words[0]!
      const draw = (rects: Iterable<Box>) => {
        const { writingMode, fontSize } = view.getComputedStyle(word)
        const mode = writingMode || 'horizontal-tb'
        return drawLines(kind, color, lineBoxes(rects, mode !== 'horizontal-tb'), mode, Number.parseFloat(fontSize) || 16)
      }
      layer!.add(LAYER_KEY, range, draw, { decorative: true })
    }
    // The words keep their own weight, which a highlight cannot give them.
    if (mark.rule === 'weight') return
    for (const each of words) each.setAttribute(SENTENCE_PAINTED_ATTRIBUTE, '')
  }

  return {
    show(next: Element[]) {
      erase()
      words = next
      paint()
    },
    /** With a sentence named, only when it is still the one lit. */
    hide(only: Element[] = words) {
      if (only !== words) return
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
