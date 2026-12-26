import type { EpubComfortSettings } from '@bookorbit/types'
import { readerTextAlignRule } from '../../epub/lib/book-alignment'
import { DIV_PARAGRAPH_ATTRIBUTE, SEMANTIC_BLOCKS } from '../../epub/lib/text-blocks'
import { HYPHENATED_TEXT, HYPHENS_OFF } from '../../epub/lib/reader-typography-css'
import { BIONIC_CLASS, INERT_ATTRIBUTE } from './bionic'
import { narrationHighlightCss, READ_ALONG_LINE_VARIABLE, type NarrationHighlightInput } from './narration-highlight'

export const LINE_FOCUS_CURRENT_CLASS = 'bo-line-focus-current'
/** On the blocks that hold the current one (a list item around its paragraph), which stay bright too. */
const LINE_FOCUS_WITHIN_CLASS = 'bo-line-focus-within'
/** On the body only while a block is current, so the rest of the page can never be dimmed alone. */
const LINE_FOCUS_ON_CLASS = 'bo-line-focus-on'
const COMFORT_STYLE_ID = 'bo-reader-comfort'
const FOCUS_BLOCKS = `${SEMANTIC_BLOCKS}, [${DIV_PARAGRAPH_ATTRIBUTE}]`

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
  const dimmed = `:is(${FOCUS_BLOCKS}):not(${current}):not(.${LINE_FOCUS_WITHIN_CLASS})`
  return [
    // Opacity multiplies down the tree, so a block inside one already dimmed is left to its parent.
    `body.${LINE_FOCUS_ON_CLASS} ${dimmed}:not(${current} *):not(${dimmed} *) { opacity: 0.3; }`,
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
    rules.push(readerTextAlignRule(false), `${HYPHENATED_TEXT} { ${HYPHENS_OFF} }`)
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
/** Where a vertical document's block end lies, for the filled highlight's line (left in vertical-rl, right in vertical-lr). */
const VERTICAL_LINE_OFFSET: Record<string, string> = {
  'vertical-rl': '0.08em 0',
  'sideways-rl': '0.08em 0',
  'vertical-lr': '-0.08em 0',
  'sideways-lr': '-0.08em 0',
}

function withLineOffset(doc: Document, css: string): string {
  const root = doc.body ?? doc.documentElement
  const mode = root ? doc.defaultView?.getComputedStyle(root).writingMode : undefined
  const offset = mode ? VERTICAL_LINE_OFFSET[mode] : undefined
  return offset ? `:root { ${READ_ALONG_LINE_VARIABLE}: ${offset}; }\n${css}` : css
}

export function applyComfortStyle(doc: Document, comfortRules: string): void {
  if (!doc.head) return
  const css = withLineOffset(doc, comfortRules)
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

/**
 * The block a spoken range starts in, for the aids to follow: the nearest block around it, or the
 * element itself when it holds the text directly and no paragraph of its own.
 */
export function spokenBlockOf(node: Node | null): Element | null {
  if (!node) return null
  const block = focusBlockOf(node)
  if (block) return block
  const el = node.nodeType === 1 ? (node as Element) : node.parentElement
  // An element that also holds paragraphs would light them too: then nothing is better than too much.
  return el && !el.querySelector(FOCUS_BLOCKS) ? el : null
}

export function hasLineFocus(doc: Document): boolean {
  return doc.getElementsByClassName(LINE_FOCUS_CURRENT_CLASS).length > 0
}

/**
 * In a scrolled view, the innermost block in the range that reaches the reading line: a height `y`
 * in horizontal text, a distance `x` from the right (vertical-rl) or the left (vertical-lr) in vertical text.
 */
export function blockAtLine(range: Range, line: { x: number; y: number }, writingMode = 'horizontal-tb'): Element | null {
  const root = range.commonAncestorContainer
  const doc = root.nodeType === 9 ? (root as Document) : root.ownerDocument
  const reaches = (box: DOMRect) => {
    if (writingMode === 'vertical-rl') return box.left <= line.x
    if (writingMode === 'vertical-lr') return box.right >= line.x
    return box.bottom >= line.y
  }
  for (const el of Array.from(doc?.body?.querySelectorAll(FOCUS_BLOCKS) ?? [])) {
    if (el.querySelector(FOCUS_BLOCKS) || !range.intersectsNode(el)) continue
    if (reaches(el.getBoundingClientRect())) return el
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
