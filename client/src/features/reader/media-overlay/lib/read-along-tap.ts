/** A tap this close to the top or bottom of the window keeps bringing up the reader controls. */
export const TAP_EDGE_BAND_PX = 64
/** The tap that stops a scrolling page lands this soon after the scroll: it is not a tap on text. */
export const TAP_AFTER_SCROLL_MS = 250

export interface ReadAlongTapContext {
  /** A read-along session is open, playing, paused or ended. */
  sessionOpen: boolean
  /** The lyrics view is shown over the page; it handles its own taps. */
  lyricsOpen: boolean
  /** Text is selected in the page. */
  hasSelection: boolean
  /** The selection popup was open when the finger went down: this tap only closes it. */
  closedSelectionPopup: boolean
  /** Height of the tap in the window, and the window's height. */
  viewportY: number
  viewportHeight: number
  /** Milliseconds since the page last scrolled. */
  sinceScrollMs: number
}

/**
 * Whether a tap on the page may move read-along narration. It never takes a tap from the reader
 * controls band, a selection or the popup it closes, the lyrics view, or a page still scrolling;
 * whether the tap is on narrated text is settled afterwards (`textTapRange`, then the overlay).
 */
export function readAlongMayTakeTap(context: ReadAlongTapContext): boolean {
  if (!context.sessionOpen || context.lyricsOpen) return false
  if (context.hasSelection || context.closedSelectionPopup) return false
  if (context.sinceScrollMs < TAP_AFTER_SCROLL_MS) return false
  return context.viewportY >= TAP_EDGE_BAND_PX && context.viewportY <= context.viewportHeight - TAP_EDGE_BAND_PX
}

const BLOCK_SELECTOR = 'p, li, blockquote, h1, h2, h3, h4, h5, h6, dd, dt, figcaption, td, th, pre, div, section, article, aside'
const NOT_TEXT_SELECTOR = 'a[href], img, svg, video, audio, button, input, select, textarea'
const CARET_SLACK_PX = 4

interface Caret {
  node: Node
  offset: number
}

function caretAt(doc: Document, x: number, y: number): Caret | null {
  const position = (
    doc as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null }
  ).caretPositionFromPoint?.(x, y)
  if (position) return { node: position.offsetNode, offset: position.offset }
  const range = (doc as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null }).caretRangeFromPoint?.(x, y)
  return range ? { node: range.startContainer, offset: range.startOffset } : null
}

function rectHolds(rect: DOMRect, x: number, y: number): boolean {
  return x >= rect.left - CARET_SLACK_PX && x <= rect.right + CARET_SLACK_PX && y >= rect.top - CARET_SLACK_PX && y <= rect.bottom + CARET_SLACK_PX
}

// Browsers snap the caret to the nearest text even for a tap on empty space, so the caret only
// counts when the character beside it is drawn under the point.
function caretUnderPoint(doc: Document, caret: Caret, x: number, y: number): boolean {
  if (caret.node.nodeType !== Node.TEXT_NODE) return false
  const length = (caret.node as Text).length
  for (const start of [caret.offset, caret.offset - 1]) {
    if (start < 0 || start >= length) continue
    const char = doc.createRange()
    char.setStart(caret.node, start)
    char.setEnd(caret.node, start + 1)
    if (Array.from(char.getClientRects()).some((rect) => rectHolds(rect, x, y))) return true
  }
  return false
}

function hasOwnText(element: Element): boolean {
  return Array.from(element.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim())
}

/**
 * The text a tap at (`x`, `y`) of the chapter document points at: from the tapped character, or the
 * tapped element, to the end of its block, so the first narrated item in it is the one tapped (or
 * the next one after a word that is not narrated). Null for empty space, a link, a picture or a
 * control: the tap then does what a tap does.
 */
export function textTapRange(doc: Document, x: number, y: number): Range | null {
  const hit = doc.elementFromPoint?.(x, y)
  const body = doc.body
  if (!hit || !body || hit === body || !body.contains(hit)) return null
  if (hit.closest(NOT_TEXT_SELECTOR)) return null
  const block = hit.closest(BLOCK_SELECTOR) ?? hit
  const range = doc.createRange()
  range.selectNodeContents(block)
  const caret = caretAt(doc, x, y)
  if (caret && block.contains(caret.node) && caretUnderPoint(doc, caret, x, y)) {
    range.setStart(caret.node, caret.offset)
    return range
  }
  if (!hasOwnText(hit)) return null
  if (hit !== block) range.setStartBefore(hit)
  return range
}
