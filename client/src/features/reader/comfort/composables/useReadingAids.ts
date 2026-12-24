import { ref } from 'vue'
import type { EpubComfortSettings } from '@bookorbit/types'
import { applyBionic, removeBionic } from '../lib/bionic'
import { applyComfortStyle, blockAtLine, firstBlockIn, focusBlockOf, hasLineFocus, setLineFocus } from '../lib/comfort-css'
import { markDivBlocks } from '../../epub/lib/text-blocks'

/** The reading ruler's band, in the coordinates of the book area it is drawn over. */
export interface RulerBand {
  top: number
  height: number
  /** The column the line sits in; the rest of the row is shaded too, so the facing page stays dim. */
  left: number
  width: number
  /** Vertical text: the band stands upright on its line, as tall as the line's column. */
  vertical?: boolean
}

export interface ReadingAidsOptions {
  comfort: () => EpubComfortSettings
  css: () => string
  /** Chapter documents currently laid out. */
  docs: () => Document[]
  /** The element the band and focus are measured against (the book area). */
  host: () => HTMLElement | null
  /** Bold word starts reflow text, so fixed-layout pages never get them. */
  allowsBionic: () => boolean
  /** True while read-along leads: the narrated sentence, not the pointer, decides the line. */
  narrating: () => boolean
  /** The narrated element in a laid-out chapter, if it is there. */
  narrated: (doc?: Document) => Element | null
  /** A scrolled view moves the focus with the reading line instead of the top of the page. */
  scrolled: () => boolean
  /** Called after bold word starts were added or removed in a laid-out chapter. */
  onTextChanged?: () => void
}

const MIN_BAND_LINES = 1.4
/** Share of the view height where the eye reads while scrolling. */
const READING_LINE = 1 / 3

function lineHeightOf(el: Element | null): number {
  const view = el?.ownerDocument.defaultView
  if (!el || !view) return 24
  const style = view.getComputedStyle(el)
  const lineHeight = Number.parseFloat(style.lineHeight)
  return Number.isFinite(lineHeight) ? lineHeight : Number.parseFloat(style.fontSize) * 1.5 || 24
}

/** Where a chapter document's viewport starts within the host, in host coordinates. */
function frameOffset(doc: Document, host: HTMLElement): { x: number; y: number } | null {
  const frame = doc.defaultView?.frameElement
  if (!frame) return null
  const frameRect = frame.getBoundingClientRect()
  const hostRect = host.getBoundingClientRect()
  return { x: frameRect.left - hostRect.left, y: frameRect.top - hostRect.top }
}

/** The horizontal extent of the column holding a point, from the block's own boxes (one per column). */
function columnAt(block: Element | null, x: number, y: number): { left: number; right: number } | null {
  if (!block) return null
  const rects = Array.from(block.getClientRects())
  const hit = rects.find((r) => y >= r.top && y <= r.bottom && x >= r.left && x <= r.right) ?? rects.find((r) => y >= r.top && y <= r.bottom)
  return hit ? { left: hit.left, right: hit.right } : null
}

/** The vertical extent of the column holding a point in vertical text, from the block's own boxes. */
function rowAt(block: Element | null, x: number, y: number): { top: number; bottom: number } | null {
  if (!block) return null
  const rects = Array.from(block.getClientRects())
  const inColumn = rects.filter((r) => x >= r.left && x <= r.right)
  // A paragraph that runs over a page break has a part on each page, one above the other.
  const distance = (r: DOMRect) => (y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0)
  const hit = inColumn.reduce<DOMRect | null>((best, r) => (!best || distance(r) < distance(best) ? r : best), null)
  return hit ? { top: hit.top, bottom: hit.bottom } : null
}

type Box = { left: number; top: number; width: number; height: number }

function boxAround(rects: DOMRect[]): Box | null {
  const shown = rects.filter((r) => r.width > 0 && r.height > 0)
  if (shown.length === 0) return null
  const left = Math.min(...shown.map((r) => r.left))
  const top = Math.min(...shown.map((r) => r.top))
  return { left, top, width: Math.max(...shown.map((r) => r.right)) - left, height: Math.max(...shown.map((r) => r.bottom)) - top }
}

/**
 * The parts in the same column as the first one. On a two page spread a sentence over the fold has a part
 * on each page shown, and one box around both would cover the text between them.
 */
function inFirstColumn(rects: DOMRect[], block: Element | null, vertical: boolean): DOMRect[] {
  const first = rects[0]
  if (!first || !block) return rects
  const x = first.left + first.width / 2
  const y = first.top + first.height / 2
  const column = Array.from(block.getClientRects()).find((c) => x >= c.left && x <= c.right && y >= c.top && y <= c.bottom)
  if (!column) return rects
  return rects.filter((r) => (vertical ? r.top < column.bottom && r.bottom > column.top : r.left < column.right && r.right > column.left))
}

/**
 * Whether a box is on the page along the axis pages turn on (across in horizontal text, down in vertical text).
 * Only that axis: a reflow inside the page (a font, bold word starts) moves text within its column, not off it.
 */
const onPage = (r: DOMRect, page: Box, turnsDown: boolean) =>
  turnsDown ? r.bottom > page.top && r.top < page.top + page.height : r.right > page.left && r.left < page.left + page.width

/**
 * The box of the parts of an element on the page shown: a sentence that runs over a page turn has a part on
 * each page. In paginated flow the page shown is the box of the text of the last relocate, kept as numbers
 * (a live range would move when the reader's aids replace text nodes), because the book area around the
 * page also holds the line ends of the pages beside it, in margins the reader cannot see. In scrolled flow,
 * and before a relocate, everything inside the book area is on screen. Null when no part is on the page.
 */
function shownPart(el: Element, host: HTMLElement, page: { doc: Document; box: Box } | null): Box | null {
  const doc = el.ownerDocument
  const rects = Array.from(el.getClientRects?.() ?? []).filter((r) => r.width > 0 && r.height > 0)
  const block = focusBlockOf(el)
  const vertical = isVertical(doc)
  if (page && page.doc === doc) {
    const turnsDown = pagesTurnDown(doc)
    return boxAround(
      inFirstColumn(
        rects.filter((r) => onPage(r, page.box, turnsDown)),
        block,
        vertical,
      ),
    )
  }
  const whole = el.getBoundingClientRect()
  const offset = frameOffset(doc, host)
  if (!offset) return whole
  const width = host.clientWidth
  const height = host.clientHeight
  const inHost = rects.filter(
    (r) =>
      (width <= 0 || (offset.x + r.right > 0 && offset.x + r.left < width)) &&
      (height <= 0 || (offset.y + r.bottom > 0 && offset.y + r.top < height)),
  )
  return boxAround(inFirstColumn(inHost, block, vertical)) ?? whole
}

function writingModeOf(doc: Document): string {
  return doc.body ? (doc.defaultView?.getComputedStyle(doc.body).writingMode ?? '') : ''
}

function isVertical(doc: Document): boolean {
  return /^(vertical|sideways)/.test(writingModeOf(doc))
}

/** The paginator stacks pages only for vertical-rl and vertical-lr: sideways text has them side by side. */
function pagesTurnDown(doc: Document): boolean {
  return writingModeOf(doc).startsWith('vertical')
}

/** How many text nodes the first-line search looks through before giving up. */
const FIRST_LINE_SEARCH_LIMIT = 200

/**
 * The first visible line box of the text in a range. A range's own rectangles can include the whole
 * box of an element it covers, so each text node is measured on its own.
 */
function firstTextLine(doc: Document, range: Range, visible: (rect: DOMRect) => boolean): { rect: DOMRect; node: Node } | null {
  const root = range.commonAncestorContainer
  const walker = doc.createTreeWalker(root.nodeType === 3 ? (root.parentNode ?? root) : root, NodeFilter.SHOW_TEXT)
  const piece = doc.createRange()
  let searched = 0
  // Start where the range does: far into a long chapter, the text before it is never measured.
  walker.currentNode = range.startContainer
  const first = range.startContainer.nodeType === 3 ? range.startContainer : walker.nextNode()
  for (let node = first; node && searched < FIRST_LINE_SEARCH_LIMIT; node = walker.nextNode()) {
    // Past the end of the page: nothing further can be on it.
    if (range.comparePoint(node, 0) > 0) break
    if (!node.textContent?.trim() || !range.intersectsNode(node)) continue
    searched++
    piece.selectNodeContents(node)
    if (node === range.startContainer) piece.setStart(node, range.startOffset)
    if (node === range.endContainer) piece.setEnd(node, range.endOffset)
    const line = Array.from(piece.getClientRects?.() ?? []).find(visible)
    if (line) return { rect: line, node }
  }
  return null
}

export function useReadingAids(options: ReadingAidsOptions) {
  const band = ref<RulerBand | null>(null)
  let sentence: Element | null = null
  /** A sentence she stepped to with narration paused leads the aids until she reads elsewhere. */
  let stepped = false
  let pointer: { doc: Document; x: number; y: number; target: Element | null } | null = null
  let lastRange: Range | null = null
  let page: { doc: Document; box: Box } | null = null
  const attached = new WeakSet<Document>()

  function place(doc: Document, host: HTMLElement, line: { top: number; height: number; x: number }, block: Element | null): RulerBand | null {
    const offset = frameOffset(doc, host)
    if (!offset) return null
    const hostHeight = host.clientHeight
    const top = offset.y + line.top
    if (top + line.height <= 0 || (hostHeight > 0 && top >= hostHeight)) return null
    const column = columnAt(block, line.x, line.top + line.height / 2)
    const width = host.clientWidth
    if (!column) return { top, height: line.height, left: 0, width }
    const left = offset.x + column.left
    // A column of the page just turned away sits beside the view: no band there, or the whole page is veiled.
    if (left + column.right - column.left <= 0 || (width > 0 && left >= width)) return null
    return { top, height: line.height, left, width: column.right - column.left }
  }

  /** A band upright on a line of vertical text, `line` in the chapter's own coordinates. */
  function placeVertical(
    doc: Document,
    host: HTMLElement,
    line: { left: number; width: number; y: number; top: number; bottom: number },
    block: Element | null,
  ): RulerBand | null {
    const offset = frameOffset(doc, host)
    if (!offset) return null
    const left = offset.x + line.left
    if (left + line.width <= 0 || (host.clientWidth > 0 && left >= host.clientWidth)) return null
    const row = rowAt(block, line.left + line.width / 2, line.y)
    if (!row) {
      // With no block to give the column, the text's own box says whether it is on the page shown.
      if (host.clientHeight > 0 && (offset.y + line.bottom < 0 || offset.y + line.top >= host.clientHeight)) return null
      return { vertical: true, top: 0, height: host.clientHeight, left, width: line.width }
    }
    const top = offset.y + row.top
    const height = row.bottom - row.top
    // Paged vertical text turns its pages up and down: a column on a page turned away sits above or below.
    if (top + height <= 0 || (host.clientHeight > 0 && top >= host.clientHeight)) return null
    return { vertical: true, top, height, left, width: line.width }
  }

  /** The band around a line box (or a point), at least `MIN_BAND_LINES` lines of `lineOf` thick, along the text's own lines. */
  function bandAround(
    doc: Document,
    host: HTMLElement,
    box: { left: number; top: number; width: number; height: number },
    lineOf: Element | null,
    block: Element | null,
  ) {
    const thickness = lineHeightOf(lineOf) * MIN_BAND_LINES
    if (isVertical(doc)) {
      const width = Math.max(box.width, thickness)
      return placeVertical(
        doc,
        host,
        { left: box.left - (width - box.width) / 2, width, y: box.top + Math.min(box.height, 1) / 2, top: box.top, bottom: box.top + box.height },
        block,
      )
    }
    const height = Math.max(box.height, thickness)
    return place(doc, host, { top: box.top - (height - box.height) / 2, height, x: box.left + Math.min(box.width, 1) / 2 }, block)
  }

  function measure() {
    const host = options.host()
    if (!host || !options.comfort().readingRuler) {
      band.value = null
      return
    }
    if ((options.narrating() || stepped) && sentence?.isConnected) {
      const shown = shownPart(sentence, host, page)
      band.value = shown ? bandAround(sentence.ownerDocument, host, shown, sentence, focusBlockOf(sentence)) : null
      return
    }
    if (pointer?.doc.defaultView) {
      const atPointer = bandAround(
        pointer.doc,
        host,
        { left: pointer.x, top: pointer.y, width: 0, height: 0 },
        pointer.target,
        focusBlockOf(pointer.target),
      )
      if (atPointer) {
        band.value = atPointer
        return
      }
    }
    band.value = firstLineBand(host)
  }

  /** With no pointer on the page (a phone, or the page just turned), the ruler starts on its first line. */
  function firstLineBand(host: HTMLElement): RulerBand | null {
    const range = lastRange
    const doc = range?.startContainer.ownerDocument
    if (!range || !doc || !range.startContainer.isConnected) return null
    const offset = frameOffset(doc, host)
    if (!offset) return null
    const found = firstTextLine(
      doc,
      range,
      (r) => r.height > 0 && offset.x + r.left >= 0 && offset.x + r.left < host.clientWidth && offset.y + r.top >= 0,
    )
    if (!found) return null
    // The block that line sits in, which may not be the one the range starts in (clipped above the view).
    const block = focusBlockOf(found.node)
    return bandAround(doc, host, found.rect, block, block)
  }

  function focus(doc: Document, block: Element | null) {
    setLineFocus(doc, options.comfort().lineFocus ? block : null)
  }

  /** The block the line focus starts on in a chapter: the narrated one, the top of the page, or the first. */
  function startingBlock(doc: Document): Element | null {
    if (options.narrating()) {
      const narrated = options.narrated(doc)
      if (narrated) return focusBlockOf(narrated)
    }
    if (lastRange && lastRange.startContainer.isConnected && lastRange.startContainer.ownerDocument === doc) {
      const visible = firstBlockIn(lastRange)
      if (visible) return visible
    }
    if (!doc.body) return null
    const whole = doc.createRange()
    whole.selectNodeContents(doc.body)
    return firstBlockIn(whole)
  }

  function handlePointer(event: PointerEvent) {
    if (options.narrating()) return
    // A chapter's elements come from its frame's realm, where `instanceof Element` is always false.
    const target = (event.target as Node | null)?.nodeType === 1 ? (event.target as Element) : null
    const doc = target?.ownerDocument ?? (event.currentTarget as Document)
    pointer = { doc, x: event.clientX, y: event.clientY, target }
    stepped = false
    const block = focusBlockOf(target)
    if (block) focus(doc, block)
    measure()
  }

  function decorate(doc: Document): boolean {
    const comfort = options.comfort()
    applyComfortStyle(doc, options.css())
    const changed = comfort.bionicReading && options.allowsBionic() ? applyBionic(doc) > 0 : removeBionic(doc)
    if (comfort.lineFocus) markDivBlocks(doc)
    else setLineFocus(doc, null)
    return changed
  }

  /** Called for each chapter as it loads. */
  function attach(doc: Document) {
    decorate(doc)
    if (options.comfort().lineFocus) focus(doc, startingBlock(doc))
    if (options.narrating()) {
      const narrated = options.narrated(doc)
      if (narrated) sentence = narrated
    }
    if (attached.has(doc)) return
    attached.add(doc)
    doc.addEventListener('pointermove', handlePointer, { passive: true })
    doc.addEventListener('pointerdown', handlePointer, { passive: true })
  }

  /** Re-applies every aid after a setting changed. */
  function refresh() {
    let changed = false
    const docs = options.docs()
    for (const doc of docs) changed = decorate(doc) || changed
    if (changed) options.onTextChanged?.()
    if (options.comfort().lineFocus) {
      for (const doc of docs) {
        if (options.narrating() || !hasLineFocus(doc)) focus(doc, startingBlock(doc))
      }
    }
    measure()
  }

  function moveToSentence(el: Element | null, isStep: boolean) {
    sentence = el
    stepped = isStep && el !== null
    if (el) focus(el.ownerDocument, focusBlockOf(el))
    measure()
  }

  function onSentence(el: Element | null) {
    moveToSentence(el, false)
  }

  /** A sentence she stepped to (previous, next) with narration paused: the aids go there too. */
  function showSentence(el: Element | null) {
    moveToSentence(el, true)
  }

  /** After a page turn, a scroll or a chapter change, the focus follows what is on screen. */
  function onRelocate(range: Range | null | undefined) {
    if (range) lastRange = range
    const box = range && !options.scrolled() ? boxAround(Array.from(range.getClientRects?.() ?? [])) : null
    page = range && box ? { doc: range.startContainer.ownerDocument ?? (range.startContainer as Document), box } : null
    if (stepped && range && !(sentence?.isConnected && range.intersectsNode(sentence))) stepped = false
    // A pointer left on the page that was turned away no longer marks a line on this one.
    if (range && pointer?.target && !range.intersectsNode(pointer.target)) pointer = null
    if (options.narrating()) {
      if (!sentence?.isConnected) {
        onSentence(options.narrated())
        return
      }
    } else if (range && !stepped && options.comfort().lineFocus) {
      const doc = range.startContainer.ownerDocument ?? (range.startContainer as Document)
      focus(doc, readingBlock(doc, range))
    }
    measure()
  }

  /** In a scrolled view the block at the reading line, along the axis the text advances on; else the top of the page. */
  function readingBlock(doc: Document, range: Range): Element | null {
    const host = options.host()
    const offset = host && options.scrolled() ? frameOffset(doc, host) : null
    if (!host || !offset) return firstBlockIn(range)
    const writingMode = writingModeOf(doc)
    const x = (writingMode === 'vertical-rl' ? host.clientWidth * (1 - READING_LINE) : host.clientWidth * READING_LINE) - offset.x
    return blockAtLine(range, { x, y: host.clientHeight * READING_LINE - offset.y }, writingMode)
  }

  return { band, attach, refresh, onSentence, showSentence, onRelocate, measure }
}
