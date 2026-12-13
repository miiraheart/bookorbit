import { shallowRef, watch } from 'vue'
import type { FoliateNarratedChapter } from '../../epub/composables/useFoliate'
import { buildLyricsChapter, type LyricsChapter } from '../lib/lyrics'

export interface LyricsChapterOptions {
  /** True while the lyrics view is shown. */
  active: () => boolean
  /** The section narration is in. */
  sectionIndex: () => number | null
  /** The narrated item; only watched while the chapter is not loaded yet. */
  fragment: () => string | null
  /** The chapter the overlay is playing, with its items and its document. */
  narratedChapter: () => FoliateNarratedChapter | null
}

/**
 * The lines of the chapter being narrated, built once per chapter from the overlay's own items and
 * a fresh copy of the chapter document. Once a chapter is built (even with no lines), narrated
 * words no longer trigger anything; before that, each one retries until the overlay is ready.
 */
export function useLyricsChapter(options: LyricsChapterOptions) {
  const chapter = shallowRef<LyricsChapter | null>(null)
  let loadingSection: number | null = null
  let loadId = 0

  async function load(section: number) {
    const source = options.narratedChapter()
    if (!source || source.sectionIndex !== section) return
    const id = ++loadId
    loadingSection = section
    let next: LyricsChapter
    try {
      next = buildLyricsChapter(section, source.href, await source.loadDocument(), source.items)
    } catch {
      next = { sectionIndex: section, lines: [], lineOf: new Map() }
    }
    if (id !== loadId) return
    loadingSection = null
    chapter.value = next
  }

  watch(
    () => {
      const section = options.active() ? options.sectionIndex() : null
      const loaded = section === null || chapter.value?.sectionIndex === section
      return [section, loaded ? null : options.fragment()] as const
    },
    ([section]) => {
      if (section === null) {
        loadId++
        loadingSection = null
        chapter.value = null
        return
      }
      if (chapter.value?.sectionIndex === section || loadingSection === section) return
      if (chapter.value) chapter.value = null
      void load(section)
    },
    { immediate: true },
  )

  return { chapter }
}
