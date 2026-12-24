import { onUnmounted, watch, type Ref } from 'vue'
import type { FoliateNarratedChapter, FoliateRenderer } from '../../epub/composables/useFoliate'
import { sentenceGroupHook } from '../lib/lyrics-sentences'
import type { SentenceMark } from '../lib/narration-highlight'
import { createSentencePaint, type PageLayer } from '../lib/sentence-paint'

interface PrintedSentence {
  words: Element[]
  show: () => void
  hide: () => void
}
type SentenceView = { mediaOverlaySentenceOf?: ((el: Element, sectionIndex: number) => PrintedSentence | null) | null }

export interface PrintedSentenceOptions {
  foliateView: Ref<unknown>
  getRenderer: () => FoliateRenderer | null
  narratedChapter: () => FoliateNarratedChapter | null
  mark: () => SentenceMark | null
}

/** Tells the shown view which printed sentence a narrated word is in, and lights that sentence. */
export function usePrintedSentence(options: PrintedSentenceOptions) {
  const groupOf = sentenceGroupHook(options.narratedChapter)
  const paint = createSentencePaint({
    mark: options.mark,
    layerOf: (doc) => {
      const content = options
        .getRenderer()
        ?.getContents?.()
        .find((item) => item.doc === doc) as { overlayer?: PageLayer | null } | undefined
      return content?.overlayer ?? null
    },
  })
  const sentenceOf = (el: Element, sectionIndex: number): PrintedSentence | null => {
    const words = groupOf(el, sectionIndex)
    return words && { words, show: () => paint.show(words), hide: () => paint.hide(words) }
  }

  function leave(view: unknown) {
    if (view) (view as SentenceView).mediaOverlaySentenceOf = null
  }

  watch(
    options.foliateView,
    (view, previous) => {
      if (previous !== view) {
        leave(previous)
        paint.hide()
      }
      if (view) (view as SentenceView).mediaOverlaySentenceOf = sentenceOf
    },
    { immediate: true },
  )
  onUnmounted(() => {
    leave(options.foliateView.value)
    paint.hide()
  })

  return { refresh: paint.refresh }
}
