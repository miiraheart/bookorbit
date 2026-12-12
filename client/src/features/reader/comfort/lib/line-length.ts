/** Average characters per word in running prose, spaces included: one word gap per this many characters. */
const CHARACTERS_PER_WORD = 6

/**
 * The width a line of `chars` characters takes in a chapter, measured in its own text font, size and
 * spacing. Null when the chapter has no body to measure in.
 */
export function measureLineWidth(doc: Document, chars: number): number | null {
  const body = doc.body
  const view = doc.defaultView
  if (!body || !view) return null
  const host = body.querySelector('p') ?? body
  const probe = doc.createElement('span')
  probe.setAttribute('aria-hidden', 'true')
  probe.style.cssText = `position: absolute !important; visibility: hidden !important; display: block !important; inline-size: ${chars}ch !important; block-size: 0 !important; padding: 0 !important; border: 0 !important;`
  host.appendChild(probe)
  const glyphs = probe.getBoundingClientRect().width
  const style = view.getComputedStyle(probe)
  probe.remove()
  if (!(glyphs > 0)) return null
  const letter = Number.parseFloat(style.letterSpacing) || 0
  const word = Number.parseFloat(style.wordSpacing) || 0
  return glyphs + chars * letter + (chars / CHARACTERS_PER_WORD) * word
}

export interface InlineSizeForLineInput {
  /** The wanted text width, in pixels. */
  lineWidth: number
  flow: 'paginated' | 'scrolled'
  /** Columns shown side by side in a paginated view. */
  columns: number
  /** The renderer's gap setting (0.05 for 5 %). */
  gap: number
}

/**
 * The renderer's `max-inline-size` that gives text columns of `lineWidth`. A scrolled view uses it as
 * the text width. A paginated view lays its columns in a box `max-inline-size` times the columns
 * wide and takes a gap of `gap / (1 - gap)` of that box from each column (paginator.js, `beforeRender`).
 */
export function inlineSizeForLine({ lineWidth, flow, columns, gap }: InlineSizeForLineInput): number {
  if (flow === 'scrolled') return Math.round(lineWidth)
  const n = Math.max(1, columns)
  const columnShare = 1 - (n * gap) / (1 - gap)
  if (!(columnShare > 0)) return Math.round(lineWidth)
  return Math.round(lineWidth / columnShare)
}
