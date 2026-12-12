import { ref, shallowRef, watch } from 'vue'
import type { FoliateNarratedChapter } from '../../epub/composables/useFoliate'
import { buildLyricsChapter, type LyricsChapter } from '../lib/lyrics'

export interface LyricsChapterOptions {
  /** True while the lyrics view is shown. */
  active: () => boolean
  /** The section narration is in. */
  sectionIndex: () => number | null
  /** The chapter the overlay is playing, with its items and its document. */
  narratedChapter: () => FoliateNarratedChapter | null
}

/**
 * The lines of the chapter being narrated, built once per chapter from the overlay's own items and
 * a fresh copy of the chapter document. A word it does not know never triggers a reload.
 */
export function useLyricsChapter(options: LyricsChapterOptions) {
  const chapter = shallowRef<LyricsChapter | null>(null)
  const loading = ref(false)
  let loadId = 0

  async function load(section: number) {
    const id = ++loadId
    chapter.value = null
    const source = options.narratedChapter()
    if (!source || source.sectionIndex !== section) return
    loading.value = true
    try {
      const doc = await source.loadDocument()
      if (id === loadId) chapter.value = buildLyricsChapter(section, source.href, doc, source.items)
    } catch {
      if (id === loadId) chapter.value = { sectionIndex: section, lines: [], lineOf: new Map() }
    } finally {
      if (id === loadId) loading.value = false
    }
  }

  watch(
    () => [options.active(), options.sectionIndex()] as const,
    ([active, section]) => {
      if (!active || section === null) {
        loadId++
        chapter.value = null
        loading.value = false
        return
      }
      if (chapter.value?.sectionIndex === section) return
      void load(section)
    },
    { immediate: true },
  )

  return { chapter, loading }
}
