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
  // A computed style reads empty once its element left the document.
  const letter = Number.parseFloat(style.letterSpacing) || 0
  const word = Number.parseFloat(style.wordSpacing) || 0
  probe.remove()
  if (!(glyphs > 0)) return null
  const width = glyphs + chars * letter + (chars / CHARACTERS_PER_WORD) * word
  return width > 0 ? width : null
}

export interface InlineSizeForLineInput {
  /** The wanted text width, in pixels. */
  lineWidth: number
  flow: 'paginated' | 'scrolled'
  /** Most columns the paginated view may show side by side. */
  columns: number
  /** The renderer's gap setting (0.05 for 5 %). */
  gap: number
  /** Width of the book area the renderer fills. */
  hostWidth: number
  /** The page width setting, which caps whatever this returns. */
  pageCap: number
}

/**
 * The renderer's `max-inline-size` that gives text columns no wider than `lineWidth`, following
 * paginator.js `beforeRender`. A scrolled view uses it as the text width. A paginated view makes a
 * box `max-inline-size` times the columns wide, never wider than the view less one gap, shows
 * `ceil(box / max-inline-size)` columns at most, and takes `gap / (1 - gap)` of the box from each.
 * When that shows fewer columns than asked, the size is worked out again for the columns shown.
 */
export function inlineSizeForLine({ lineWidth, flow, columns, gap, hostWidth, pageCap }: InlineSizeForLineInput): number {
  if (flow === 'scrolled') return Math.round(Math.min(lineWidth, pageCap))
  const room = hostWidth > 0 ? hostWidth * (1 - gap) : Infinity
  let shown = Math.max(1, columns)
  for (;;) {
    const columnShare = 1 - (shown * gap) / (1 - gap)
    const size = Math.round(Math.min(pageCap, columnShare > 0 ? lineWidth / columnShare : lineWidth))
    if (!(size > 0)) return Math.round(pageCap)
    const divisor = Math.min(shown, Math.ceil(Math.min(room, size * shown) / size))
    if (divisor >= shown) return size
    shown = divisor
  }
}
