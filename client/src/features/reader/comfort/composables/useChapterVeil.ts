import { computed, ref, watch } from 'vue'

export interface ChapterVeilOptions {
  /** True while the reader paints the page colours. */
  pageColoured: () => boolean
  /** The reader's page colour. */
  pageBg: () => string
  docs: () => Document[]
}

/** The colour the reading ruler veils the page with: the reader's page colour, or the chapter's own. */
export function useChapterVeil(options: ChapterVeilOptions) {
  /** The background a chapter paints itself, for a book whose page colours the reader leaves alone. */
  const chapterBackground = ref<string | null>(null)
  const colour = computed(() => (options.pageColoured() ? options.pageBg() : (chapterBackground.value ?? options.pageBg())))

  function sample(doc: Document) {
    const view = doc.defaultView
    const painted = [doc.body, doc.documentElement]
      .map((el) => (el && view ? view.getComputedStyle(el).backgroundColor : ''))
      .find((value) => value && value !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(value))
    chapterBackground.value = painted ?? null
  }

  // Sampled while the reader painted the page, the colour is the reader's; read it again once the book's own shows.
  watch(options.pageColoured, (coloured) => {
    const doc = options.docs()[0]
    if (!coloured && doc) requestAnimationFrame(() => sample(doc))
  })

  return { colour, sample }
}
