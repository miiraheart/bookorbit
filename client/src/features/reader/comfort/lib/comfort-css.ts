import type { EpubComfortSettings } from '@bookorbit/types'
import { readerTextAlignRule } from '../../epub/lib/book-alignment'
import { BIONIC_CLASS, INERT_ATTRIBUTE } from './bionic'
import { narrationHighlightCss, type NarrationHighlightInput } from './narration-highlight'

export const LINE_FOCUS_CURRENT_CLASS = 'bo-line-focus-current'
/** On the blocks that hold the current one (a list item around its paragraph), which stay bright too. */
const LINE_FOCUS_WITHIN_CLASS = 'bo-line-focus-within'
/** On the body only while a block is current, so the rest of the page can never be dimmed alone. */
const LINE_FOCUS_ON_CLASS = 'bo-line-focus-on'
/** Marks a `div` that holds running text itself, for books whose paragraphs are divs. */
const FOCUS_BLOCK_ATTRIBUTE = 'data-bo-focus-block'
const COMFORT_STYLE_ID = 'bo-reader-comfort'
const SEMANTIC_BLOCKS = 'p, li, blockquote, dd, dt, h1, h2, h3, h4, h5, h6, figcaption, pre, td, th'
const FOCUS_BLOCKS = `${SEMANTIC_BLOCKS}, [${FOCUS_BLOCK_ATTRIBUTE}]`

export interface ComfortCssInput extends Omit<NarrationHighlightInput, 'comfort'> {
  comfort: EpubComfortSettings
  /**
   * Room added above and below a chapter while read-along follows in a scrolled view, so its first
   * and last sentences can reach the middle of the screen too. Null when not following.
   */
  followRoom?: number | null
  /** At very large sizes a justified line of a few words opens wide gaps, so text sets ragged instead. */
  largeText?: boolean
}

function lineFocusRules(): string[] {
  const current = `.${LINE_FOCUS_CURRENT_CLASS}`
  return [
    `body.${LINE_FOCUS_ON_CLASS} :is(${FOCUS_BLOCKS}):not(${current}):not(.${LINE_FOCUS_WITHIN_CLASS}):not(${current} *) { opacity: 0.3; }`,
    `body ${current} { opacity: 1 !important; }`,
    `@media (prefers-reduced-motion: no-preference) { body :is(${FOCUS_BLOCKS}) { transition: opacity 0.2s ease; } }`,
  ]
}

/** The reading-comfort rules for a chapter. They apply even when the book keeps its own styles. */
export function comfortCss(input: ComfortCssInput): string {
  const { comfort } = input
  const rules = [
    narrationHighlightCss(input),
    `b.${BIONIC_CLASS}[${INERT_ATTRIBUTE}] { font-weight: bolder !important; font-style: inherit; color: inherit; background-color: transparent !important; }`,
  ]
  if (comfort.plainAlignment) {
    rules.push(readerTextAlignRule(false), 'p, li, blockquote, dd { hyphens: manual !important; -webkit-hyphens: manual !important; }')
  } else if (input.largeText) {
    rules.push(readerTextAlignRule(false))
  }
  if (input.followRoom) {
    rules.push(`body { padding-block: ${Math.round(input.followRoom)}px !important; }`)
  }
  if (comfort.lineFocus) rules.push(...lineFocusRules())
  return rules.filter(Boolean).join('\n')
}

/** Writes the rules into a chapter, replacing what an earlier call wrote. */
export function applyComfortStyle(doc: Document, css: string): void {
  if (!doc.head) return
  let style = doc.getElementById(COMFORT_STYLE_ID)
  if (!style) {
    style = doc.createElement('style')
    style.id = COMFORT_STYLE_ID
  }
  if (style.textContent !== css) style.textContent = css
  if (style !== doc.head.lastElementChild) doc.head.appendChild(style)
}

/** The first block the visible range reaches into, for the line focus after a page turn. */
export function firstBlockIn(range: Range): Element | null {
  const start = focusBlockOf(range.startContainer)
  if (start) return start
  const root = range.commonAncestorContainer
  const doc = root.nodeType === 9 ? (root as Document) : root.ownerDocument
  for (const el of Array.from(doc?.body?.querySelectorAll(FOCUS_BLOCKS) ?? [])) {
    if (range.intersectsNode(el)) return el
  }
  return null
}

/** The block the line focus keeps bright: the nearest block element around a node. */
export function focusBlockOf(node: Node | null): Element | null {
  const el = node?.nodeType === 1 ? (node as Element) : (node?.parentElement ?? null)
  return el?.closest(FOCUS_BLOCKS) ?? null
}

/** Lets the line focus work in books that set their paragraphs as plain divs. */
export function markDivBlocks(doc: Document): void {
  for (const div of Array.from(doc.body?.getElementsByTagName('div') ?? [])) {
    if (div.hasAttribute(FOCUS_BLOCK_ATTRIBUTE) || div.querySelector(`${SEMANTIC_BLOCKS}, div`)) continue
    if (div.textContent?.trim()) div.setAttribute(FOCUS_BLOCK_ATTRIBUTE, '')
  }
}

export function hasLineFocus(doc: Document): boolean {
  return doc.getElementsByClassName(LINE_FOCUS_CURRENT_CLASS).length > 0
}

/** In a scrolled view, the innermost block in the range that reaches the reading line at `y`. */
export function blockAtLine(range: Range, y: number): Element | null {
  const root = range.commonAncestorContainer
  const doc = root.nodeType === 9 ? (root as Document) : root.ownerDocument
  for (const el of Array.from(doc?.body?.querySelectorAll(FOCUS_BLOCKS) ?? [])) {
    if (el.querySelector(FOCUS_BLOCKS) || !range.intersectsNode(el)) continue
    if (el.getBoundingClientRect().bottom >= y) return el
  }
  return firstBlockIn(range)
}

export function setLineFocus(doc: Document, block: Element | null): void {
  const unchanged =
    block?.isConnected &&
    block.ownerDocument === doc &&
    block.classList.contains(LINE_FOCUS_CURRENT_CLASS) &&
    doc.body?.classList.contains(LINE_FOCUS_ON_CLASS)
  if (unchanged) return
  for (const cls of [LINE_FOCUS_CURRENT_CLASS, LINE_FOCUS_WITHIN_CLASS]) {
    for (const el of Array.from(doc.getElementsByClassName(cls))) el.classList.remove(cls)
  }
  const current = block?.isConnected && block.ownerDocument === doc ? block : null
  doc.body?.classList.toggle(LINE_FOCUS_ON_CLASS, current !== null)
  if (!current) return
  current.classList.add(LINE_FOCUS_CURRENT_CLASS)
  for (let el = current.parentElement?.closest(FOCUS_BLOCKS); el; el = el.parentElement?.closest(FOCUS_BLOCKS))
    el.classList.add(LINE_FOCUS_WITHIN_CLASS)
}
