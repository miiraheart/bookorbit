import { EPUB_COMFORT_DEFAULTS, isHexColor, type EpubComfortSettings } from '@bookorbit/types'
import { BIONIC_CLASS } from './bionic'
import { readableAlpha, rgba } from './contrast'

/** Put on the narrated sentence by the read-along player, beside the book's own active class. */
export const READ_ALONG_SENTENCE_CLASS = 'bo-read-along-sentence'
/** Put on the spoken word when the book is narrated word by word. */
export const READ_ALONG_WORD_CLASS = 'bo-read-along-word'

const LEGACY_HIGHLIGHT = '#4fc3f7'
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
  /** The word's own fill on top of the soft sentence, so the two together stay readable. */
  strongOnSoft: string | null
}

function tints({ comfort, themeHighlight, page }: NarrationHighlightInput): Tints {
  const opacity = comfort.readAlongHighlightOpacity
  const chosen = isHexColor(comfort.readAlongHighlightColor) ? comfort.readAlongHighlightColor : isHexColor(themeHighlight) ? themeHighlight : null
  const pageHex = page && isHexColor(page.fg) && isHexColor(page.bg) ? page : null
  if (chosen || !pageHex) {
    const color = chosen ?? LEGACY_HIGHLIGHT
    return { color, strong: rgba(color, opacity), soft: rgba(color, opacity * SOFT_SHARE), strongOnSoft: null }
  }
  // The untouched default never costs the text its contrast, in any theme; a strength she set is kept.
  const color = isHexColor(pageHex.link) ? pageHex.link : pageHex.fg
  const total = opacity === EPUB_COMFORT_DEFAULTS.readAlongHighlightOpacity ? readableAlpha(color, pageHex.fg, pageHex.bg, opacity) : opacity
  const soft = total * SOFT_SHARE
  const strongOnSoft = Math.max(0, 1 - (1 - total) / (1 - soft))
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
  const sentence = `.${READ_ALONG_SENTENCE_CLASS}`
  const word = `.${READ_ALONG_WORD_CLASS}`
  const unit = input.comfort.readAlongHighlightUnit
  const style = input.comfort.readAlongHighlightStyle
  const t = tints(input)
  const at = (selector: string) => `${SCOPE} ${selector}`

  const strong = unit === 'sentence' ? [at(sentence), at(`${active}:not(${word})`)] : [at(active)]
  const rules = [
    // Nothing inside a lit element may paint over it, whatever the book or the page theme set.
    `${at(`:is(${active}, ${sentence}) :not(${word}):not(${active})`)} { background-color: transparent !important; }`,
    `${strong.join(', ')} { ${strongDeclarations(style, t.color, t.strong)} }`,
  ]
  if (style === 'bold') rules.push(`${strong.map((s) => `${s} *:not(b.${BIONIC_CLASS})`).join(', ')} { font-weight: 700 !important; }`)
  if (unit === 'sentence-word') {
    rules.push(
      `${at(`${sentence}:not(${active})`)} { background-color: ${t.soft} !important; border-radius: 0.15em; box-decoration-break: clone; -webkit-box-decoration-break: clone; }`,
    )
    if (style === 'filled' && t.strongOnSoft) rules.push(`${at(`${sentence} ${active}`)} { background-color: ${t.strongOnSoft} !important; }`)
  }
  if (unit === 'sentence') {
    rules.push(`${at(word)} { background-color: transparent !important; text-decoration: none !important; outline: none !important; }`)
  }
  return rules.join('\n')
}
