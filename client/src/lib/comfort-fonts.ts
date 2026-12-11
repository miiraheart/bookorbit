import { COMFORT_FONT_BASE_PATH, findComfortFont, type ComfortFont } from '@bookorbit/types'

/**
 * The @font-face rules for one bundled comfort font. URLs are absolute because chapter documents
 * load from blob URLs, against which a root-relative path does not resolve. A face is downloaded
 * only when text set in it is drawn, so emitting the rules for the chosen family alone keeps the
 * other families off the network.
 */
export function comfortFontFaceCss(font: ComfortFont, origin: string): string {
  return font.files
    .map((file) =>
      [
        '@font-face {',
        `  font-family: '${font.family}';`,
        `  src: url('${origin}${COMFORT_FONT_BASE_PATH}/${file.file}') format('woff2');`,
        `  font-weight: ${file.weight};`,
        `  font-style: ${file.style};`,
        '  font-display: swap;',
        file.unicodeRange ? `  unicode-range: ${file.unicodeRange};` : '',
        '}',
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .join('\n')
}

/** Rules for the comfort font a `font-family` value names, or nothing when it names none. */
export function comfortFontFaceCssFor(fontFamily: string | null | undefined, origin = globalThis.location?.origin ?? ''): string {
  const font = findComfortFont(fontFamily)
  return font ? comfortFontFaceCss(font, origin) : ''
}

const DOCUMENT_STYLE_ID = 'bo-comfort-font-faces'

/** Declares the chosen comfort font in the app document itself, for views drawn outside the book. */
export function declareComfortFontInDocument(fontFamily: string | null | undefined, doc: Document = document): void {
  const css = comfortFontFaceCssFor(fontFamily)
  let style = doc.getElementById(DOCUMENT_STYLE_ID)
  if (!css) {
    style?.remove()
    return
  }
  if (!style) {
    style = doc.createElement('style')
    style.id = DOCUMENT_STYLE_ID
    doc.head.appendChild(style)
  }
  if (style.textContent !== css) style.textContent = css
}
