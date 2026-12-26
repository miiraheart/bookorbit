import { computed, onMounted, onUnmounted, ref, watch, type Ref } from 'vue'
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
import { AVERAGE_CHARACTER_EM, columnsThatFit, minColumnWidth } from '../lib/follow'
import { inlineSizeForLine, measureLineWidth } from '../lib/line-length'
import { comfortPreset, type ComfortPresetId } from '../lib/presets'
import { useComfortI18n } from '../i18n'
import { useReadAlongFollow, type FollowView } from './useReadAlongFollow'
import { useReaderDisplayBridge } from './useReaderDisplayBridge'
import { useReadingAids } from './useReadingAids'
import { useVoiceLead, type SpokenText } from './useVoiceLead'
import { useChapterVeil } from './useChapterVeil'

export type { SpokenText }

export interface ReaderComfortOptions {
  bookSettings: ReturnType<typeof useReaderSettings>
  readerState: ReturnType<typeof useReaderState>
  mediaOverlay: ReturnType<typeof useMediaOverlay>
  shouldApplyStyles: Ref<boolean>
  /** True while the reader paints the page colours, also on a book that keeps its own formatting. */
  pageColoured?: Ref<boolean>
  isFixedLayout: Ref<boolean>
  containerRef: Ref<HTMLElement | null>
  foliateView: Ref<unknown>
  getRenderer: () => FoliateRenderer | null
  mediaActiveClass: Readonly<Ref<string | null>>
  /** Saves a look change on the book, as the settings panel does. */
  applyLook: (partial: Partial<ReaderState>) => void
  /** Draws the saved highlights again after the chapter text was rewrapped. */
  redrawAnnotations: () => void
  /** Lays the renderer out again with `rendererOptions()`. */
  reapplyRenderer: () => void
  goTo: (target: string) => Promise<unknown> | undefined
  /** Generated speech of a book without narration, followed by the aids like narration. */
  speech?: SpokenText
}

const LARGE_TEXT_PX = 40
/** The renderer's own gap (paginator.js `--_gap`), used when the book keeps its own styles. */
const FOLIATE_DEFAULT_GAP = 0.07
const RATE_SAVE_DELAY_MS = 800

/** Read-along and reading-comfort wiring for the EPUB reader. */
export function useReaderComfort(options: ReaderComfortOptions) {
  const { readerState, mediaOverlay } = options
  const { ct } = useComfortI18n()

  const comfort = computed(() => pickComfort(options.bookSettings.effective.value as EpubReaderSettings))
  /** A fixed-layout book hides the switches of the aids that reflow text, so none of them applies there. */
  const activeComfort = computed<EpubComfortSettings>(() =>
    options.isFixedLayout.value
      ? { ...comfort.value, plainAlignment: false, maxLineChars: null, lineFocus: false, readingRuler: false, bionicReading: false }
      : comfort.value,
  )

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

  /** Width of a line at the chosen character limit, measured in the laid-out chapter's own text. */
  const lineWidth = ref<number | null>(null)
  function measureLine() {
    measureLineIn(loadedDocs()[0])
  }

  function measureLineIn(doc: Document | undefined) {
    const chars = activeComfort.value.maxLineChars
    if (chars === null) {
      lineWidth.value = null
      return
    }
    const measured = (doc ? measureLineWidth(doc, chars) : null) ?? chars * AVERAGE_CHARACTER_EM * readerState.state.value.fontSize
    if (lineWidth.value === null || Math.abs(measured - lineWidth.value) >= 1) lineWidth.value = measured
  }
  const lineCap = computed(() => {
    if (lineWidth.value === null || activeComfort.value.maxLineChars === null) return undefined
    const columns = height.value > width.value ? 1 : columnCap.value
    const gap = options.shouldApplyStyles.value ? readerState.state.value.gap : FOLIATE_DEFAULT_GAP
    return inlineSizeForLine({
      lineWidth: lineWidth.value,
      flow: rendererFlow.value,
      columns,
      gap,
      hostWidth: width.value,
      pageCap: readerState.state.value.maxInlineSize,
    })
  })

  function rendererOptions(): ApplyReaderStateOptions {
    return {
      flow: rendererFlow.value,
      maxColumnCount: columnCap.value,
      minInlineSize: minColumnWidth(readerState.state.value.fontSize),
      maxInlineSize: lineCap.value,
    }
  }

  watch([rendererFlow, columnCap, lineCap], () => options.reapplyRenderer())

  function loadedDocs(): Document[] {
    return (options.getRenderer()?.getContents?.() ?? []).flatMap((content) => (content.doc ? [content.doc] : []))
  }

  const css = computed(() => {
    const mode = readerState.activeMode.value
    return comfortCss({
      comfort: activeComfort.value,
      activeClass: options.mediaActiveClass.value ?? MEDIA_OVERLAY_DEFAULT_ACTIVE_CLASS,
      themeHighlight: readerState.currentTheme.value.highlight ?? null,
      page: (options.pageColoured ?? options.shouldApplyStyles).value ? { fg: mode.fg, bg: mode.bg, link: mode.link } : null,
      followRoom: following() ? height.value * 0.5 : null,
      largeText: !options.isFixedLayout.value && readerState.state.value.fontSize >= LARGE_TEXT_PX,
    })
  })

  const chapterSections = new WeakMap<Document, number>()
  const voice = useVoiceLead({
    mediaOverlay,
    speech: options.speech,
    followPaused: () => follow.paused.value,
    docs: loadedDocs,
    sectionOf: (doc) => chapterSections.get(doc),
  })
  const aids = useReadingAids({
    comfort: () => activeComfort.value,
    css: () => css.value,
    docs: loadedDocs,
    host: () => options.containerRef.value,
    allowsBionic: () => !options.isFixedLayout.value,
    narrating: () => voice.leads(),
    narrated: (doc) => voice.current(doc),
    scrolled: () => rendererFlow.value === 'scrolled',
    onTextChanged: () => {
      options.redrawAnnotations()
      ;(options.foliateView.value as { redrawSearchResults?: () => void } | null)?.redrawSearchResults?.()
    },
    keepPlace: () => {
      type PlaceView = {
        lastLocation?: { cfi?: string } | null
        getCFI?: (index: number, range: Range) => string
        resolveNavigation?: (cfi: string) => { index?: number; anchor?: (doc: Document) => Range | null } | undefined
      }
      const view = options.foliateView.value as PlaceView | null
      type PlaceRenderer = FoliateRenderer & { place?: Range | Element | null; reanchor?: (anchor: Range | Element) => Promise<void> }
      const renderer = options.getRenderer() as PlaceRenderer | null
      const reported = view?.lastLocation?.cfi
      const shown = renderer?.getContents?.()[0]
      // While another chapter loads, the renderer names that one but still holds the text and the place of the last.
      const settled = !!reported && !!shown && view?.resolveNavigation?.(reported)?.index === shown.index
      // The renderer's own place first: once an aid moved the text, the page can start before it, and
      // taking the start of the page each time would lose up to a page with every switch.
      const place = settled ? renderer?.place : null
      // The aids replace text, never elements, and a saved location holds no place between two elements.
      if (place && 'nodeType' in place) return () => void renderer?.reanchor?.(place)
      const cfi = (place && shown && view?.getCFI?.(shown.index, place)) || reported
      return () => {
        if (!cfi || !renderer?.reanchor) return
        const resolved = view?.resolveNavigation?.(cfi)
        // Another chapter coming onto the screen: the place belongs to the one leaving.
        const content = renderer.getContents?.().find((item) => item.index === resolved?.index)
        const anchor = content?.doc ? resolved?.anchor?.(content.doc) : null
        if (anchor) void renderer.reanchor(anchor)
      }
    },
  })

  const follow = useReadAlongFollow({
    active: following,
    position: () => comfort.value.readAlongFollow,
    reopenCurrent: async () => {
      const fragment = mediaOverlay.currentFragment.value
      if (!fragment) return null
      await options.goTo(fragment)
      return voice.current()
    },
  })

  watch(options.foliateView, (view) => follow.install((view as FollowView | null) ?? null), { immediate: true })
  watch(() => readerState.state.value, measureLine, { flush: 'post' })
  watch([css, activeComfort], () => {
    measureLine()
    aids.refresh()
    requestAnimationFrame(() => follow.recentre())
  })
  watch(
    () => comfort.value.customThemes,
    (themes) => readerState.setCustomThemes(themes),
    { immediate: true },
  )

  voice.connect(aids)
  // A resized or turned screen moves the lines under the ruler.
  watch([width, height], () => requestAnimationFrame(() => aids.measure()))
  // Pressing play is a return to the voice, like Back to narration: a scroll before the pause no longer holds the view.
  watch(mediaOverlay.isPlaying, (playing, was) => {
    if (playing && !was && follow.paused.value) void follow.resume()
  })

  watch(mediaOverlay.isActive, (active, wasActive) => {
    if (active && !wasActive) {
      const minutes = comfort.value.readAlongSleepMinutes
      if (minutes > 0) mediaOverlay.sleepTimer.startTimer(minutes)
    }
    if (!active) follow.reset()
  })

  // Speed keys and the slider move in quick steps; only where the reader settles is saved.
  let rateSave: ReturnType<typeof setTimeout> | undefined
  watch(mediaOverlay.rate, (rate) => {
    clearTimeout(rateSave)
    if (!mediaOverlay.isActive.value || rate === comfort.value.readAlongRate) return
    rateSave = setTimeout(() => {
      if (mediaOverlay.rate.value !== comfort.value.readAlongRate)
        options.bookSettings.updateAccountSettings({ readAlongRate: mediaOverlay.rate.value })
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
  const fontWatch = new AbortController()

  const veil = useChapterVeil({
    pageColoured: () => (options.pageColoured ?? options.shouldApplyStyles).value,
    pageBg: () => readerState.activeMode.value.bg,
    pageFg: () => readerState.activeMode.value.fg,
    docs: loadedDocs,
  })

  /** `section` is the book section the chapter holds, as the renderer's load event gives it. */
  function onChapterLoad(doc: Document, section?: number) {
    if (section !== undefined) chapterSections.set(doc, section)
    // The renderer shows the frame only after this, and a hidden frame has no computed colours in every browser.
    requestAnimationFrame(() => veil.sample(doc))
    aids.attach(doc)
    // Measured in this chapter, once shown: the renderer lists it among its contents only after this.
    const measureHere = () => {
      // A font of a chapter already left may finish loading later: only a chapter still shown is measured.
      if (loadedDocs().includes(doc)) measureLineIn(doc)
    }
    requestAnimationFrame(measureHere)
    void doc.fonts?.ready.then(measureHere)
    // A font picked later loads in this document after it was measured with the fallback.
    doc.fonts?.addEventListener('loadingdone', measureHere, { signal: fontWatch.signal })
    follow.listen(doc)
    const renderer = options.getRenderer() as (FoliateRenderer & EventTarget) | null
    if (renderer && !scrollWatched.has(renderer)) {
      scrollWatched.add(renderer)
      renderer.addEventListener('scroll', onRendererScroll)
    }
    voice.chapterLoaded(doc)
  }

  function onRelocate(range: Range | null | undefined, reason?: string) {
    follow.onRelocate(reason)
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
    fontWatch.abort()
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
    veilColour: veil.colour,
    veilInk: veil.ink,
    followPaused: follow.paused,
    resumeFollow: follow.resume,
    /** Lets following the voice carry on from where narration moves next, without centring now. */
    releaseFollow: follow.release,
    holdFollow: follow.hold,
    showBackToNarration,
    lyricsActive,
    followsInScroll: computed(following),
  }
}
