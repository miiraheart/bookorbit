import { DIV_PARAGRAPH_ATTRIBUTE } from '../../epub/lib/text-blocks'

/** A paragraph, or a div the chapter uses as one (marked on load in every chapter). */
const PARAGRAPHS = `p, [${DIV_PARAGRAPH_ATTRIBUTE}]`
/** Paragraphs set apart from the running text, often in another size: a title, an epigraph, a caption. */
const SET_APART = 'hgroup, header, blockquote, figure, aside, table'
/** Enough paragraphs to find the usual size without reading a whole long chapter. */
const SAMPLED_PARAGRAPHS = 40

function sampleParagraphs(body: HTMLElement, view: Window, keep: (el: Element) => boolean) {
  const sample: { el: Element; size: string; length: number }[] = []
  for (const el of body.querySelectorAll(PARAGRAPHS)) {
    if (!keep(el)) continue
    sample.push({ el, size: view.getComputedStyle(el).fontSize, length: el.textContent?.length ?? 0 })
    if (sample.length >= SAMPLED_PARAGRAPHS) break
  }
  return sample
}

/**
 * A paragraph of the chapter's running text: the first one in the size that holds the most of its
 * first paragraphs' text, so a styled title or an epigraph is not taken for the text, even when it is
 * as many paragraphs. Quotes and headers are left out, unless the book sets all its text in them.
 */
function runningParagraph(body: HTMLElement, view: Window): Element | null {
  const outside = sampleParagraphs(body, view, (el) => !el.closest(SET_APART))
  const sample = outside.length > 0 ? outside : sampleParagraphs(body, view, () => true)
  const text = new Map<string, number>()
  for (const { size, length } of sample) text.set(size, (text.get(size) ?? 0) + length)
  const usual = [...text].reduce<[string, number] | null>((best, entry) => (best && best[1] >= entry[1] ? best : entry), null)?.[0]
  return sample.find(({ size }) => size === usual)?.el ?? body.querySelector('p')
}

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
  const host = runningParagraph(body, view) ?? body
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

/**
 * True when the page width setting keeps text columns narrower than the character limit asks and a
 * wider page would fit on this screen; when the screen is what limits them, widening does nothing.
 */
export function pageWidthLimitsLine(input: InlineSizeForLineInput): boolean {
  const room = input.hostWidth * (1 - input.gap)
  if (!(input.pageCap < room)) return false
  return inlineSizeForLine({ ...input, pageCap: room }) > inlineSizeForLine(input)
}
