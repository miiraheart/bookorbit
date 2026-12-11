import { computed, onMounted, onUnmounted, watch, type Ref } from 'vue'
import { useElementSize } from '@vueuse/core'
import { toast } from 'vue-sonner'
import type { EpubComfortSettings, EpubReaderSettings } from '@bookorbit/types'
import type { useReaderSettings } from '../../shared/composables/useReaderSettings'
import type { ApplyReaderStateOptions, ReaderState, useReaderState } from '../../epub/composables/useReaderState'
import type { FoliateRenderer } from '../../epub/composables/useFoliate'
import type { useMediaOverlay } from '../../media-overlay/composables/useMediaOverlay'
import { MEDIA_OVERLAY_DEFAULT_ACTIVE_CLASS } from '../../media-overlay/lib/media-overlay-highlight'
import { comfortCss } from '../lib/comfort-css'
import { pickComfort } from '../lib/pick-comfort'
import { columnsThatFit, minColumnWidth } from '../lib/follow'
import { fragmentId } from '../lib/lyrics'
import { comfortPreset, type ComfortPresetId } from '../lib/presets'
import { useComfortI18n } from '../i18n'
import { useReadAlongFollow, type FollowView } from './useReadAlongFollow'
import { useReaderDisplayBridge } from './useReaderDisplayBridge'
import { useReadingAids } from './useReadingAids'

export interface ReaderComfortOptions {
  bookSettings: ReturnType<typeof useReaderSettings>
  readerState: ReturnType<typeof useReaderState>
  mediaOverlay: ReturnType<typeof useMediaOverlay>
  shouldApplyStyles: Ref<boolean>
  isFixedLayout: Ref<boolean>
  containerRef: Ref<HTMLElement | null>
  foliateView: Ref<unknown>
  getRenderer: () => FoliateRenderer | null
  getMediaActiveClass: () => string | null
  /** Saves a look change on the book, as the settings panel does. */
  applyLook: (partial: Partial<ReaderState>) => void
  /** Draws the saved highlights again after the chapter text was rewrapped. */
  redrawAnnotations: () => void
  /** Lays the renderer out again with `rendererOptions()`. */
  reapplyRenderer: () => void
  goTo: (target: string) => Promise<unknown> | undefined
}

const LARGE_TEXT_PX = 40
const RATE_SAVE_DELAY_MS = 800

/** Read-along and reading-comfort wiring for the EPUB reader. */
export function useReaderComfort(options: ReaderComfortOptions) {
  const { readerState, mediaOverlay } = options
  const { ct } = useComfortI18n()

  const comfort = computed(() => pickComfort(options.bookSettings.effective.value as EpubReaderSettings))

  /** Saves for the account and, while read-along plays, applies speed and sleep timer at once. */
  function updateComfort(patch: Partial<EpubComfortSettings>) {
    options.bookSettings.updateAccountSettings(patch)
    if (!mediaOverlay.isActive.value) return
    if (patch.readAlongRate !== undefined) mediaOverlay.setRate(patch.readAlongRate)
    const minutes = patch.readAlongSleepMinutes
    if (minutes !== undefined) {
      if (minutes > 0) mediaOverlay.sleepTimer.startTimer(minutes)
      else mediaOverlay.sleepTimer.cancelTimer()
    }
  }

  const rendererFlow = computed<ReaderState['flow']>(() => {
    if (options.isFixedLayout.value) return 'paginated'
    if (mediaOverlay.isActive.value && comfort.value.readAlongScrolledView) return 'scrolled'
    return readerState.state.value.flow
  })
  const following = () => mediaOverlay.isActive.value && rendererFlow.value === 'scrolled' && !options.isFixedLayout.value

  const { width, height } = useElementSize(options.containerRef)
  const columnCap = computed(() => columnsThatFit(width.value, readerState.state.value.fontSize, readerState.state.value.maxColumnCount))

  function rendererOptions(): ApplyReaderStateOptions {
    return { flow: rendererFlow.value, maxColumnCount: columnCap.value, minInlineSize: minColumnWidth(readerState.state.value.fontSize) }
  }

  watch([rendererFlow, columnCap], () => options.reapplyRenderer())

  function loadedDocs(): Document[] {
    return (options.getRenderer()?.getContents?.() ?? []).flatMap((content) => (content.doc ? [content.doc] : []))
  }

  const css = computed(() => {
    const mode = readerState.activeMode.value
    return comfortCss({
      comfort: comfort.value,
      activeClass: options.getMediaActiveClass() ?? MEDIA_OVERLAY_DEFAULT_ACTIVE_CLASS,
      themeHighlight: readerState.currentTheme.value.highlight ?? null,
      page: options.shouldApplyStyles.value ? { fg: mode.fg, bg: mode.bg, isDark: readerState.isDark.value } : null,
      followRoom: following() ? height.value * 0.5 : null,
      largeText: readerState.state.value.fontSize >= LARGE_TEXT_PX,
    })
  })

  const aids = useReadingAids({
    comfort: () => comfort.value,
    css: () => css.value,
    docs: loadedDocs,
    host: () => options.containerRef.value,
    allowsBionic: () => !options.isFixedLayout.value,
    narrating: () => mediaOverlay.isActive.value,
    onTextChanged: options.redrawAnnotations,
  })

  function narratedElement(): Element | null {
    const id = fragmentId(mediaOverlay.currentFragment.value)
    if (!id) return null
    for (const doc of loadedDocs()) {
      const el = doc.getElementById(id)
      if (el) return el
    }
    return null
  }

  const follow = useReadAlongFollow({
    active: following,
    position: () => comfort.value.readAlongFollow,
    reopenCurrent: async () => {
      const fragment = mediaOverlay.currentFragment.value
      if (!fragment) return null
      await options.goTo(fragment)
      return narratedElement()
    },
  })

  watch(options.foliateView, (view) => follow.install((view as FollowView | null) ?? null), { immediate: true })
  watch([css, comfort], () => {
    aids.refresh()
    requestAnimationFrame(() => follow.recentre())
  })
  watch(
    () => comfort.value.customThemes,
    (themes) => readerState.setCustomThemes(themes),
    { immediate: true },
  )

  watch(mediaOverlay.currentFragment, () => requestAnimationFrame(() => aids.onSentence(narratedElement())))

  watch(mediaOverlay.isActive, (active, wasActive) => {
    if (active && !wasActive) {
      const minutes = comfort.value.readAlongSleepMinutes
      if (minutes > 0) mediaOverlay.sleepTimer.startTimer(minutes)
    }
    if (!active) {
      follow.reset()
      aids.onSentence(null)
    }
  })

  // Speed keys and the slider move in quick steps; only where the reader settles is saved.
  let rateSave: ReturnType<typeof setTimeout> | undefined
  watch(mediaOverlay.rate, (rate) => {
    clearTimeout(rateSave)
    if (!mediaOverlay.isActive.value || rate === comfort.value.readAlongRate) return
    rateSave = setTimeout(() => {
      if (mediaOverlay.rate.value !== comfort.value.readAlongRate) options.bookSettings.updateAccountSettings({ readAlongRate: mediaOverlay.rate.value })
    }, RATE_SAVE_DELAY_MS)
  })

  /** Read-along starts at the saved speed. */
  function beforeNarration() {
    mediaOverlay.setRate(comfort.value.readAlongRate)
  }

  let measureFrame = 0
  function onRendererScroll() {
    cancelAnimationFrame(measureFrame)
    measureFrame = requestAnimationFrame(() => aids.measure())
  }
  const scrollWatched = new WeakSet<object>()

  function onChapterLoad(doc: Document) {
    aids.attach(doc)
    follow.listen(doc)
    const renderer = options.getRenderer() as (FoliateRenderer & EventTarget) | null
    if (renderer && !scrollWatched.has(renderer)) {
      scrollWatched.add(renderer)
      renderer.addEventListener('scroll', onRendererScroll)
    }
  }

  function onRelocate(range: Range | null | undefined) {
    aids.onRelocate(range)
  }

  function applyPreset(id: ComfortPresetId) {
    const preset = comfortPreset(id, readerState.state.value)
    options.applyLook(preset.look as Partial<ReaderState>)
    updateComfort(preset.comfort)
    toast.success(ct('presets.applied', { name: ct(id === 'dyslexia' ? 'presets.dyslexia' : 'presets.adhd') }))
  }

  const lyricsActive = computed(() => mediaOverlay.isActive.value && comfort.value.readAlongLyrics && !options.isFixedLayout.value)
  const showBackToNarration = computed(() => follow.paused.value && following() && !lyricsActive.value)

  const bridge = useReaderDisplayBridge()
  let unregister: (() => void) | null = null
  onMounted(() => {
    unregister = bridge.register({
      state: readerState.state,
      comfort,
      isFixedLayout: options.isFixedLayout,
      updateLook: options.applyLook,
      updateComfort,
      applyPreset,
    })
  })
  onUnmounted(() => {
    clearTimeout(rateSave)
    unregister?.()
    cancelAnimationFrame(measureFrame)
    follow.install(null)
  })

  return {
    comfort,
    updateComfort,
    applyPreset,
    rendererFlow,
    rendererOptions,
    beforeNarration,
    onChapterLoad,
    onRelocate,
    rulerBand: aids.band,
    followPaused: follow.paused,
    resumeFollow: follow.resume,
    showBackToNarration,
    lyricsActive,
    followsInScroll: computed(following),
  }
}
