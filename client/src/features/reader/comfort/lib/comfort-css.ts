import { EPUB_COMFORT_DEFAULTS, isHexColor, type EpubComfortSettings } from '@bookorbit/types'
import { readerTextAlignRule } from '../../epub/lib/book-alignment'
import { BIONIC_CLASS, INERT_ATTRIBUTE } from './bionic'

export const LINE_FOCUS_CURRENT_CLASS = 'bo-line-focus-current'
const COMFORT_STYLE_ID = 'bo-reader-comfort'
const FOCUS_BLOCKS = 'p, li, blockquote, dd, dt, h1, h2, h3, h4, h5, h6, figcaption, pre, td, th'
const LEGACY_HIGHLIGHT = '#4fc3f7'

export interface ComfortCssInput {
  comfort: EpubComfortSettings
  /** The class foliate puts on the narrated sentence. */
  activeClass: string
  /** Highlight colour the page theme suggests (a custom theme's own), used when none is chosen. */
  themeHighlight: string | null
  /** Text and page colours, when the reader styles the page; null keeps the book's own. */
  page: { fg: string; bg: string; isDark: boolean } | null
  /**
   * Room added above and below a chapter while read-along follows in a scrolled view, so its first
   * and last sentences can reach the middle of the screen too. Null when not following.
   */
  followRoom?: number | null
  /** At very large sizes a justified line of a few words opens wide gaps, so text sets ragged instead. */
  largeText?: boolean
}

function highlightColor({ comfort, themeHighlight, page }: ComfortCssInput): string {
  if (isHexColor(comfort.readAlongHighlightColor)) return comfort.readAlongHighlightColor
  if (isHexColor(themeHighlight)) return themeHighlight
  if (page) return `color-mix(in hsl, ${page.fg}, ${page.bg} ${page.isDark ? '55%' : '65%'})`
  return LEGACY_HIGHLIGHT
}

/** Untouched highlight settings leave the reader's long-standing highlight exactly as it was. */
function isDefaultHighlight({ comfort, themeHighlight }: ComfortCssInput): boolean {
  return (
    comfort.readAlongHighlightColor === null &&
    !isHexColor(themeHighlight) &&
    comfort.readAlongHighlightStyle === 'filled' &&
    comfort.readAlongHighlightOpacity === EPUB_COMFORT_DEFAULTS.readAlongHighlightOpacity
  )
}

function highlightRule(input: ComfortCssInput, selector: string): string {
  if (isDefaultHighlight(input)) return ''
  const color = highlightColor(input)
  const percent = Math.round(input.comfort.readAlongHighlightOpacity * 100)
  const tint = `color-mix(in srgb, ${color} ${percent}%, transparent)`
  const base = `${selector} { border-radius: 0.15em; box-decoration-break: clone; -webkit-box-decoration-break: clone;`
  switch (input.comfort.readAlongHighlightStyle) {
    case 'underline':
      return `${base} background-color: transparent !important; text-decoration: underline ${color} 0.14em !important; text-underline-offset: 0.2em !important; text-decoration-skip-ink: none; }`
    case 'outline':
      return `${base} background-color: transparent !important; outline: 0.12em solid ${color} !important; outline-offset: 0.1em; }`
    case 'bold':
      return `${base} background-color: transparent !important; font-weight: 700 !important; } ${selector} * { font-weight: 700 !important; }`
    default:
      return `${base} background-color: ${tint} !important; }`
  }
}

/** The reading-comfort rules for a chapter. They apply even when the book keeps its own styles. */
export function comfortCss(input: ComfortCssInput): string {
  const { comfort } = input
  const active = `.${CSS.escape(input.activeClass.trim() || '-epub-media-overlay-active')}`
  const rules = [
    highlightRule(input, active),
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
  if (comfort.maxLineChars !== null) {
    rules.push(`body { max-inline-size: ${comfort.maxLineChars}ch !important; margin-inline: auto !important; }`)
  }
  if (comfort.lineFocus) {
    const current = `.${LINE_FOCUS_CURRENT_CLASS}`
    rules.push(
      `body :is(${FOCUS_BLOCKS}):not(${current}):not(:has(${current})):not(${current} *) { opacity: 0.3; transition: opacity 0.2s ease; }`,
      `body ${current} { opacity: 1 !important; transition: opacity 0.2s ease; }`,
    )
  }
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

export function setLineFocus(doc: Document, block: Element | null): void {
  for (const el of Array.from(doc.getElementsByClassName(LINE_FOCUS_CURRENT_CLASS))) if (el !== block) el.classList.remove(LINE_FOCUS_CURRENT_CLASS)
  block?.classList.add(LINE_FOCUS_CURRENT_CLASS)
}
