import { EPUB_COMFORT_DEFAULTS, isHexColor, type EpubComfortSettings } from '@bookorbit/types'
import { BIONIC_CLASS } from './bionic'
import { blend, cssAlpha, readableAlpha, rgba } from './contrast'
import { OUTRANK_PUBLISHER } from '../../epub/lib/text-blocks'

/** Put on the narrated sentence by the read-along player, beside the book's own active class. */
export const READ_ALONG_SENTENCE_CLASS = 'bo-read-along-sentence'
/** Put by the marker on every word of a printed sentence, when the book tags no sentences (view.js `MediaOverlayMarks`). */
export const SENTENCE_GROUP_ATTRIBUTE = 'data-bo-sentence-group'
/** Put on those words while the sentence is painted in one piece (sentence-paint.ts), so none of them is lit on its own. */
export const SENTENCE_PAINTED_ATTRIBUTE = 'data-bo-sentence-painted'
/** Put on the spoken word when the book is narrated word by word. */
export const READ_ALONG_WORD_CLASS = 'bo-read-along-word'

const LEGACY_HIGHLIGHT = '#4fc3f7'
/** Calm, high-visibility tints offered in the colour picker, with the key of their spoken name. */
export const HIGHLIGHT_SWATCHES = [
  { value: '#ffd54f', name: 'yellow' },
  { value: '#81d4fa', name: 'skyBlue' },
  { value: '#a5d6a7', name: 'mint' },
  { value: '#f48fb1', name: 'pink' },
  { value: '#ffab91', name: 'peach' },
  { value: '#ce93d8', name: 'lavender' },
] as const
/** Share of the chosen strength the sentence gets while its spoken word is marked on top. */
const SOFT_SHARE = 0.45
/**
 * Raises every rule above the book's own `span.<active>` and the reader's plain `.<active>` default,
 * whatever order the style elements sit in.
 */
const SCOPE = 'html:root body'

export interface NarrationHighlightInput {
  comfort: Pick<EpubComfortSettings, 'readAlongHighlightColor' | 'readAlongHighlightStyle' | 'readAlongHighlightOpacity' | 'readAlongHighlightUnit'>
  /** The class foliate puts on the narrated item. */
  activeClass: string
  /** Highlight colour the page theme suggests (a custom theme's own), used when none is chosen. */
  themeHighlight: string | null
  /** Page colours, when the reader styles the page; null keeps the book's own. */
  page: { fg: string; bg: string; link: string } | null
}

interface Tints {
  color: string
  strong: string
  soft: string
  /** The word's own fill on top of the soft sentence, so the two together reach the strength and no further. */
  strongOnSoft: string
}

/** How a printed sentence is painted in one piece: with a rule of the chapter's own style (its fill or its weight), a drawn line, or both. */
export interface SentenceMark {
  rule: 'fill' | 'weight' | null
  line: { kind: 'underline' | 'outline' | 'dotted'; color: string } | null
}

export function sentenceMark(input: NarrationHighlightInput): SentenceMark | null {
  const { readAlongHighlightUnit: unit, readAlongHighlightStyle: style } = input.comfort
  if (unit === 'word') return null
  if (style === 'filled') return { rule: 'fill', line: null }
  const { color } = tints(input)
  if (unit === 'sentence-word') return { rule: null, line: { kind: 'dotted', color } }
  return style === 'bold' ? { rule: 'weight', line: null } : { rule: null, line: { kind: style, color } }
}

/** The sentence and the word-on-sentence shares that together make `total`, in the byte steps a page paints alpha with. */
function layers(total: number): { soft: number; strongOnSoft: number } {
  const soft = total * SOFT_SHARE
  const round = (value: number) => cssAlpha(Math.round(value * 255) / 255)
  return { soft: round(soft), strongOnSoft: round(Math.max(0, 1 - (1 - total) / (1 - soft))) }
}

function tints({ comfort, themeHighlight, page }: NarrationHighlightInput): Tints {
  const opacity = comfort.readAlongHighlightOpacity
  const chosen = isHexColor(comfort.readAlongHighlightColor) ? comfort.readAlongHighlightColor : isHexColor(themeHighlight) ? themeHighlight : null
  const pageHex = page && isHexColor(page.fg) && isHexColor(page.bg) ? page : null
  const color = chosen ?? (pageHex ? (isHexColor(pageHex.link) ? pageHex.link : pageHex.fg) : LEGACY_HIGHLIGHT)
  const painted = (bg: string) => (alpha: number) => {
    const { soft, strongOnSoft } = layers(alpha)
    return [blend(color, bg, alpha), blend(color, blend(color, bg, soft), strongOnSoft)]
  }
  // The untouched default never costs the text its contrast, in any theme and with any colour; a strength she set is kept.
  const total =
    pageHex && opacity === EPUB_COMFORT_DEFAULTS.readAlongHighlightOpacity
      ? readableAlpha(color, pageHex.fg, pageHex.bg, opacity, painted(pageHex.bg))
      : opacity
  const { soft, strongOnSoft } = layers(total)
  return { color, strong: rgba(color, total), soft: rgba(color, soft), strongOnSoft: rgba(color, strongOnSoft) }
}

function strongDeclarations(style: EpubComfortSettings['readAlongHighlightStyle'], color: string, fill: string): string {
  const shape = 'border-radius: 0.15em; box-decoration-break: clone; -webkit-box-decoration-break: clone;'
  switch (style) {
    case 'underline':
      return `${shape} background-color: transparent !important; text-decoration: underline ${color} 0.14em !important; text-underline-offset: 0.2em !important; text-decoration-skip-ink: none;`
    case 'outline':
      return `${shape} background-color: transparent !important; outline: 0.12em solid ${color} !important; outline-offset: 0.1em;`
    case 'bold':
      return `${shape} background-color: transparent !important; font-weight: 700 !important;`
    default:
      return `${shape} background-color: ${fill} !important;`
  }
}

/**
 * The read-along highlight for a chapter. The narrated item carries the book's active class; while
 * the player marks them, its sentence carries `bo-read-along-sentence` and a spoken word inside it
 * `bo-read-along-word`. A book narrated sentence by sentence has the active class and the sentence
 * class on one element and no word class. An active class alone (an older player, or the resume
 * marker shown before playing) is lit in every unit.
 */
export function narrationHighlightCss(input: NarrationHighlightInput): string {
  const active = `.${CSS.escape(input.activeClass.trim() || '-epub-media-overlay-active')}`
  const sentence = `:not([${SENTENCE_PAINTED_ATTRIBUTE}]).${READ_ALONG_SENTENCE_CLASS}`
  const painted = `[${SENTENCE_PAINTED_ATTRIBUTE}]`
  const word = `.${READ_ALONG_WORD_CLASS}`
  const unit = input.comfort.readAlongHighlightUnit
  const style = input.comfort.readAlongHighlightStyle
  const t = tints(input)
  const at = (selector: string) => `${SCOPE} ${selector}`

  const strong = unit === 'sentence' ? [at(sentence), at(`${active}:not(${word})`)] : [at(active)]
  const rules = [
    // Nothing inside a lit element may paint over it, whatever the book or the page theme set.
    `${at(`:is(${active}, .${READ_ALONG_SENTENCE_CLASS}) :not(${word}):not(${active})`)} { background-color: transparent !important; }`,
    `${strong.join(', ')} { ${strongDeclarations(style, t.color, t.strong)} }`,
  ]
  if (style === 'bold') rules.push(`${strong.map((s) => `${s} *:not(b.${BIONIC_CLASS})`).join(', ')} { font-weight: 700 !important; }`)
  // Only the filled style has a strength to set, so only it tints the sentence around the word. The
  // other styles mark the sentence with a faint dotted line: no fill, so the text keeps its contrast.
  if (unit === 'sentence-word' && style === 'filled') {
    rules.push(
      `${at(`${sentence}:not(${active})`)} { background-color: ${t.soft} !important; border-radius: 0.15em; box-decoration-break: clone; -webkit-box-decoration-break: clone; }`,
      `${at(`${painted}${active}`)}, ${at(`${sentence} ${active}`)} { background-color: ${t.strongOnSoft} !important; }`,
    )
  } else if (unit === 'sentence-word') {
    rules.push(
      // A bottom edge, not a text decoration, so a line the book draws through the sentence stays.
      // On the block end, which is under horizontal text and beside vertical text.
      // As heavy as the page colour rule that sets every border to the text colour.
      `${at(`${sentence}:not(${active})${OUTRANK_PUBLISHER}`)} { border-block-end: 0.08em dotted ${t.color} !important; border-block-end-color: ${t.color} !important; box-decoration-break: clone; -webkit-box-decoration-break: clone; }`,
    )
  }
  if (unit === 'sentence') {
    // A word that is itself one of the words of a sentence the book does not tag stays lit with it.
    rules.push(
      `${at(`${word}:not(${sentence})`)} { background-color: transparent !important; text-decoration: none !important; outline: none !important; }`,
    )
  }
  if (unit !== 'word' && style === 'filled') {
    rules.push(`::highlight(${READ_ALONG_SENTENCE_CLASS}) { background-color: ${unit === 'sentence' ? t.strong : t.soft}; }`)
  } else if (unit === 'sentence' && style === 'bold') {
    // The punctuation between the words, where no weight can be set and Chromium draws no stroke.
    rules.push(`::highlight(${READ_ALONG_SENTENCE_CLASS}) { text-shadow: 0.02em 0 currentColor, -0.02em 0 currentColor; }`)
  }
  return rules.join('\n')
}
