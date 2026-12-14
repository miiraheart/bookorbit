import { computed, ref, watch } from 'vue'
import { BODY_TEXT_BLOCKS } from '../../epub/lib/text-blocks'

export interface ChapterVeilOptions {
  /** True while the reader paints the page colours. */
  pageColoured: () => boolean
  /** The reader's page colours. */
  pageBg: () => string
  pageFg: () => string
  docs: () => Document[]
}

/** A colour that is really painted: not transparent. */
function painted(value: string | undefined): value is string {
  return !!value && value !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(value)
}

/**
 * The colours the reading ruler is drawn in: the reader's page colours, or, for a book whose
 * colours the reader leaves alone, the chapter's own background (the veil) and text (the edge).
 */
export function useChapterVeil(options: ChapterVeilOptions) {
  const chapterBackground = ref<string | null>(null)
  const chapterInk = ref<string | null>(null)
  const colour = computed(() => (options.pageColoured() ? options.pageBg() : (chapterBackground.value ?? options.pageBg())))
  const ink = computed(() => (options.pageColoured() ? options.pageFg() : (chapterInk.value ?? options.pageFg())))

  function sample(doc: Document) {
    const view = doc.defaultView
    const style = (el: Element | null | undefined) => (el && view ? view.getComputedStyle(el) : null)
    const page = [doc.body, doc.documentElement].map(style)
    chapterBackground.value = page.map((s) => s?.backgroundColor).find(painted) ?? null
    // The prose's own colour, which may differ from the body's.
    const prose = style(doc.body?.querySelector(BODY_TEXT_BLOCKS))
    chapterInk.value = [prose, ...page].map((s) => s?.color).find(painted) ?? null
  }

  // Sampled while the reader painted the page, the colours are the reader's; read them again once the book's own show.
  watch(options.pageColoured, (coloured) => {
    const doc = options.docs()[0]
    if (!coloured && doc) requestAnimationFrame(() => sample(doc))
  })

  return { colour, ink, sample }
}
