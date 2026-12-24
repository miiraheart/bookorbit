export const MEDIA_OVERLAY_DEFAULT_ACTIVE_CLASS = '-epub-media-overlay-active'
export const MEDIA_OVERLAY_HIGHLIGHT_CSS_VARIABLE = '--bookorbit-media-overlay-highlight'

const MEDIA_OVERLAY_HIGHLIGHT_STYLE_ID = 'bo-media-overlay-highlight'
const MEDIA_OVERLAY_DEFAULT_HIGHLIGHT = 'rgba(79, 195, 247, 0.3)'

type MediaOverlayBook = {
  media?: { activeClass?: string }
  sections?: { mediaOverlay?: unknown }[]
}

export function ensureMediaOverlayActiveClass(book: unknown): void {
  if (!book || typeof book !== 'object') return

  const epubBook = book as MediaOverlayBook
  if (!epubBook.sections?.some((section) => section.mediaOverlay)) return

  epubBook.media ??= {}
  if (!epubBook.media.activeClass?.trim()) {
    epubBook.media.activeClass = MEDIA_OVERLAY_DEFAULT_ACTIVE_CLASS
  }
}

export function injectMediaOverlayHighlightCss(doc: Document, activeClass?: string | null): void {
  if (!doc.head || doc.getElementById(MEDIA_OVERLAY_HIGHLIGHT_STYLE_ID)) return

  const resolvedActiveClass = activeClass?.trim() || MEDIA_OVERLAY_DEFAULT_ACTIVE_CLASS
  const escapedActiveClass = (doc.defaultView?.CSS ?? CSS).escape(resolvedActiveClass)
  const style = doc.createElement('style')
  style.id = MEDIA_OVERLAY_HIGHLIGHT_STYLE_ID
  style.textContent = `.${escapedActiveClass} { background-color: var(${MEDIA_OVERLAY_HIGHLIGHT_CSS_VARIABLE}, ${MEDIA_OVERLAY_DEFAULT_HIGHLIGHT}) !important; border-radius: 0.15em; box-decoration-break: clone; -webkit-box-decoration-break: clone; }`
  doc.head.appendChild(style)
}

export interface ResumeMark {
  el: Element
  cls: string
}

/**
 * Hands the resume mark over once narration lights an item. When that item is the marked element,
 * foliate has just put the same class on it, so the class stays; anywhere else it comes off.
 */
export function releaseResumeMark(mark: ResumeMark | null, narratedId: string | null): void {
  if (!mark || (narratedId && mark.el.id === narratedId)) return
  mark.el.classList.remove(mark.cls)
}
