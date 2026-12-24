<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useLocalStorage } from '@vueuse/core'
import { useRoute, useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { useFoliate, type RelocateDetail } from './epub/composables/useFoliate'
import { getSelectionAnchor, type SelectionDetail } from './epub/composables/useFoliateSelection'
import { useReaderProgress, type NewerPosition } from './shared/composables/useReaderProgress'
import { useReadingSession } from './shared/composables/useReadingSession'
import { useReaderPageTitle } from './shared/composables/useReaderPageTitle'
import { useReaderState } from './epub/composables/useReaderState'
import { useReaderLook } from './epub/composables/useReaderLook'
import { useReaderSettings } from './shared/composables/useReaderSettings'
import { useCustomFonts } from './epub/composables/useCustomFonts'
import { useVisibility } from './shared/composables/useVisibility'
import { useWakeLock } from './shared/composables/useWakeLock'
import { useFullscreen } from './shared/composables/useFullscreen'
import { useBookmarks } from './epub/composables/useBookmarks'
import { useAnnotations } from './epub/composables/useAnnotations'
import { useReaderAnnotationActions } from './epub/composables/useReaderAnnotationActions'
import { useReaderMarksRefresh } from './epub/composables/useReaderMarksRefresh'
import { useToc } from './epub/composables/useToc'
import { useSearch, type FoliateView } from './epub/composables/useSearch'
import { useReaderSelection } from './epub/composables/useReaderSelection'
import { useReaderSidebarPin } from './epub/composables/useReaderSidebarPin'
import { useReaderKeyboardShortcuts } from './epub/composables/useReaderKeyboardShortcuts'
import { useFoliateTts } from '@/features/tts/composables/useFoliateTts'
import { useTtsPlayer } from '@/features/tts/composables/useTtsPlayer'
import { useTtsMiniPlayerUi } from '@/features/tts/composables/useTtsMiniPlayerUi'
import { useTtsPreferences } from '@/features/tts/composables/useTtsPreferences'
import { useTtsPosition } from '@/features/tts/composables/useTtsPosition'
import { useTtsKeyboard } from '@/features/tts/composables/useTtsKeyboard'
import { getProviders, getVoices } from '@/features/tts/api/tts.api'
import { useMediaOverlay } from './media-overlay/composables/useMediaOverlay'
import { useGoToChapter } from './media-overlay/composables/useGoToChapter'
import { useReadAlongTap } from './media-overlay/composables/useReadAlongTap'
import { mediaOverlayFragmentSeconds, resolveMediaOverlayResume, type MediaOverlayResumePosition } from './media-overlay/lib/media-overlay-resume'
import {
  injectMediaOverlayHighlightCss,
  MEDIA_OVERLAY_DEFAULT_ACTIVE_CLASS,
  releaseResumeMark,
  type ResumeMark,
} from './media-overlay/lib/media-overlay-highlight'
import { nothingToNarrate, startMediaOverlayWithFallback } from './media-overlay/lib/media-overlay-start'
import { mediaOverlayEntriesOverlapping } from './media-overlay/lib/media-overlay-range'
import { showsNarrationPlayerOnOpen } from './media-overlay/lib/narration-on-open'
import TtsResumePrompt from '@/features/tts/components/TtsResumePrompt.vue'
import ReaderHeader from './epub/components/ReaderHeader.vue'
import ReaderFooter from './epub/components/ReaderFooter.vue'
import ReaderSidebar from './epub/components/ReaderSidebar.vue'
import ReaderSettingsPanel from './epub/components/ReaderSettingsPanel.vue'
import NewerPositionDialog from './epub/components/NewerPositionDialog.vue'
import SelectionPopup from './epub/components/SelectionPopup.vue'
import ReaderSearchPanel from './epub/components/ReaderSearchPanel.vue'
import NoteDialog from './shared/components/NoteDialog.vue'
import DictionaryPopover from './epub/components/DictionaryPopover.vue'
import TranslationPopover from './epub/components/TranslationPopover.vue'
import TranslationSheet from './epub/components/TranslationSheet.vue'
import KeyboardShortcutsModal from './epub/components/KeyboardShortcutsModal.vue'
import CbzReaderView from './cbz/CbzReaderView.vue'
import ReadAlongLyrics from './comfort/components/ReadAlongLyrics.vue'
import ReaderComfortOverlays from './comfort/components/ReaderComfortOverlays.vue'
import { useReaderComfort } from './comfort/composables/useReaderComfort'
import { spokenBlockOf } from './comfort/lib/comfort-css'
import { useLyricsChapter } from './comfort/composables/useLyricsChapter'
import { fragmentId, lyricsHighlightCss, lyricsMarksWords, narratedElementIn } from './comfort/lib/lyrics'
import { comfortFontFaceCssFor } from '@/lib/comfort-fonts'
import AudiobookReaderView from './audiobook/AudiobookReaderView.vue'
import type { FoliateLocationContext, FoliateRenderer } from './epub/composables/useFoliate'
import type { EpubMediaOverlayPlaylist, EpubReaderSettings } from '@bookorbit/types'
import { findMatchingCfiRange } from './epub/utils'
import { getFormatGroup, isCustomFontCssFamily } from '@bookorbit/types'
import { resolveReaderResumeTarget } from '@/lib/reading-checkpoint'
import { api } from '@/lib/api'
import { useAuth } from '@/features/auth/composables/useAuth'
import { useCoverVersions } from '@/features/book/composables/useCoverVersions'

const PdfV4ReaderView = defineAsyncComponent(() => import('./pdf-v4/PdfV4ReaderView.vue'))

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const { coverUrl } = useCoverVersions()
const bookId = Number(route.params.bookId)
const fileId = Number(route.params.fileId)
const fileFormat = (route.query.format as string) || 'epub'
const bookMeta = useReaderPageTitle(bookId)
const normalizedFileFormat = fileFormat.toLowerCase()
const isAudioFormat = getFormatGroup(fileFormat) === 'audio'
const isPdfFormat = fileFormat === 'pdf'
const isDjvuFormat = normalizedFileFormat === 'djvu'
const isComicFormat = fileFormat === 'cbz' || fileFormat === 'cbr' || fileFormat === 'cb7' || isDjvuFormat
// PDF, comic and audiobook files open in their own readers, which own their lifecycle and their keys.
const isSpecializedReader = isAudioFormat || isPdfFormat || isComicFormat
const pageImageSource = isDjvuFormat ? 'djvu' : 'cbz'
const isPeekMode = computed(() => {
  const mode = route.query.mode
  return (Array.isArray(mode) ? mode[0] : mode) === 'peek'
})
const trackingEnabled = computed(() => !isPeekMode.value)
const isTtsAvailable = normalizedFileFormat === 'epub'

const containerRef = ref<HTMLElement | null>(null)
const showSidebar = ref(false)
const showSettings = ref(false)
const showSearch = ref(false)
const showTapZones = ref(false)
const searchInitialQuery = ref('')
const sectionFractions = ref<number[]>([])
const sidebarLocationMetaByCfi = ref<Record<string, { chapterTitle: string | null; percentage: number | null }>>({})
let sidebarLocationResolveSeq = 0

const bookSettings = useReaderSettings(fileId, fileFormat)

const readerState = useReaderState()
const { state, activeMode, pageIsDark, setFontFaceCSS } = readerState
const look = useReaderLook({
  readerState,
  bookSettings,
  getRenderer: () => getRenderer(),
  layOut: layOutRenderer,
  reopen: reopenEpubAtCurrentLocation,
})
const { shouldApplyStyles, pageColoured, applyUpdate, resetSettings } = look

const customFonts = useCustomFonts()

const { onActivity, elapsedMinutes } = useReadingSession(
  fileId,
  () => ({
    percentage: progress.percentage.value,
    cfi: progress.cfi.value,
    pageNumber: progress.pageNumber.value,
  }),
  { trackingEnabled },
)

const progress = useReaderProgress(bookId, fileId, elapsedMinutes, 0, {
  trackingEnabled,
  narrationSeconds: narrationSecondsAt,
  onNarrationMovedBack: handleNarrationMovedBack,
  onSuperseded: handleSaveSuperseded,
})
const { cfi, chapterTitle, sectionIndex, totalSections, fraction, locationTotal, footerMode, cycleFooterMode, updateHeadsFeet } = progress

const { user } = useAuth()
const toolbarPinnedByDefault = useLocalStorage(
  computed(() => `reader:epub:toolbar-pinned-by-default:${user.value?.id}`),
  false,
  { writeDefaults: false },
)
const visibility = useVisibility(!isSpecializedReader && toolbarPinnedByDefault.value)
const { headerVisible, footerVisible, isPinned, handleMiddleTap, togglePinned, hideOverlays, setVisibilityLock } = visibility
const showReaderHeader = computed(() => headerVisible.value && !showTapZones.value)

function setToolbarPinnedByDefault(pinned: boolean) {
  toolbarPinnedByDefault.value = pinned
}
const { toggleFullscreen } = useFullscreen()

useWakeLock()

const bookmarks = useBookmarks()
const annotations = useAnnotations()

const toc = useToc()
const { chapters, expandedHrefs, activeHref, setChapters, toggleExpand } = toc

const search = useSearch()
const { results: searchResults, isSearching, search: doSearch, clear: clearSearch } = search

const selection = useReaderSelection()
const { canPinSidebar, isSidebarPinned, toggleSidebarPinned, shouldCloseAfterNavigation } = useReaderSidebarPin(fileId)

function toggleSidebar() {
  showSidebar.value = !showSidebar.value
}

function closeSidebar() {
  showSidebar.value = false
}

function goBack() {
  router.back()
}

function toggleSearch() {
  showSearch.value = !showSearch.value
}

function toggleTapZones() {
  showTapZones.value = !showTapZones.value
}

function closeTapZones() {
  showTapZones.value = false
}

async function toggleBookmark() {
  const wasBookmarked = bookmarks.isCurrentCfiBookmarked.value
  const saved = await bookmarks.toggle(bookId, cfi.value ?? '', chapterTitle.value, fileId)
  if (!saved) toast.error(t(wasBookmarked ? 'reader.toast.bookmarkDeleteFailed' : 'reader.toast.bookmarkSaveFailed'))
}

function handleToggleBookmark() {
  void toggleBookmark()
}

function closeAnyPanel() {
  if (showTapZones.value) {
    showTapZones.value = false
  } else if (showSearch.value) {
    closeSearch()
  } else if (showSidebar.value) {
    closeSidebar()
  } else if (showSettings.value) {
    showSettings.value = false
  } else {
    handleMiddleTap()
  }
}

const { showHelpModal } = useReaderKeyboardShortcuts(
  {
    toggleSidebar,
    toggleSearch,
    toggleBookmark: handleToggleBookmark,
    toggleFullscreen,
    cycleFooterMode,
    closePanel: closeAnyPanel,
    goToStart: () => navigateToFraction(0),
    goToEnd: () => navigateToFraction(1),
  },
  { enabled: !isSpecializedReader },
)

function toggleHelpModal() {
  showHelpModal.value = !showHelpModal.value
}

async function startTrackedReading() {
  const query = { ...route.query }
  delete query.mode
  await router.replace({ name: 'reader', params: route.params, query })
  await nextTick()
  await progress.save()
  onActivity()
}

const chapterStartFraction = computed(() => {
  const fracs = sectionFractions.value
  const idx = sectionIndex.value
  return fracs[idx] ?? 0
})

const chapterEndFraction = computed(() => {
  const fracs = sectionFractions.value
  const idx = sectionIndex.value
  return fracs[idx + 1] ?? 1
})

const showDictionary = ref(false)
const dictionaryWord = ref('')
const dictionaryPosition = ref({ x: 0, y: 0, showBelow: false })

const showTranslation = ref(false)
const translationText = ref('')
const translationPosition = ref({ x: 0, y: 0, showBelow: false })
const isMobile = typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0)

function getLookupPosition() {
  const { x, top, bottom } = selection.getAnchor.value?.() ?? getSelectionAnchor()
  const showBelow = top < 120
  return { x: Math.max(100, Math.min(x, window.innerWidth - 150)), y: showBelow ? bottom + 10 : top - 50, showBelow }
}

function handleDefine() {
  dictionaryWord.value = selection.text.value
  dictionaryPosition.value = getLookupPosition()
  selection.dismiss()
  showDictionary.value = true
}

function handleTranslate() {
  translationText.value = selection.text.value
  translationPosition.value = getLookupPosition()
  selection.dismiss()
  showTranslation.value = true
}

const initialNavigationPending = ref(true)

const {
  foliateReady,
  setFoliateSource,
  clearFoliateSource,
  getServerTextBlocks,
  getVisibleRange,
  getBlockIndexForRange,
  highlightBlock,
  blockStart,
  showResumeHighlightFromCfi,
  showResumeHighlightFromBlock,
  clearHighlight,
} = useFoliateTts()
const { startPlayback, isActive, currentBook, currentBlockIndex, currentChapterIndex, playbackState, primeAudioContext } = useTtsPlayer()
const { setExpanded: setMiniPlayerExpanded, setReaderFooterVisible } = useTtsMiniPlayerUi()
const { loadBookPreferences, loadUserPreferences, defaultProviderId, defaultVoiceId, defaultSpeed } = useTtsPreferences()
const ttsPosition = useTtsPosition()
const mediaOverlay = useMediaOverlay()
let mediaOverlayStartId = 0

const isMediaOverlayAvailable = computed(() => isTtsAvailable && hasMediaOverlay.value)
const isTtsActive = computed(() => isActive.value && currentBook.value?.bookFileId === fileId)
const isNavigationLocked = computed(
  () =>
    initialNavigationPending.value ||
    (isTtsActive.value && playbackState.value === 'playing') ||
    (mediaOverlay.isActive.value && mediaOverlay.isPlaying.value),
)

useTtsKeyboard(() => mediaOverlay.isActive.value, {
  togglePlayPause: mediaOverlay.toggle,
  prevBlock: mediaOverlay.prevSentence,
  nextBlock: mediaOverlay.nextSentence,
  increaseSpeed: mediaOverlay.increaseRate,
  decreaseSpeed: mediaOverlay.decreaseRate,
})
const isOverlayFooterVisible = computed(() => footerVisible.value && !showTapZones.value)
const showTtsResumePrompt = ref(false)
const clearingSavedTtsPosition = ref(false)
const pendingTtsChapterNavigation = ref<number | null>(null)
const lastNavigationBlockedToastAt = ref(0)
let mediaOverlayPlaylistPromise: Promise<EpubMediaOverlayPlaylist | null> | null = null
// A paused narration can still finish loading its page. Keep its relocations separate from
// reading progress until the reader explicitly navigates, rather than relying on playback state.
let relocationSource: 'text' | 'narration' = 'text'

watch(mediaOverlay.isPlaying, (playing) => {
  if (playing) relocationSource = 'narration'
})

function ensureTtsAvailable(): boolean {
  if (isTtsAvailable) return true
  toast.error(t('reader.toast.ttsEpubOnly'))
  return false
}

function applySavedTtsResumeHighlight() {
  if (!isTtsAvailable) return
  if (!foliateReady.value || isTtsActive.value) return
  const saved = ttsPosition.savedPosition.value
  if (!saved?.cfi) return

  // Clear any stale TTS marker before applying the current saved one.
  clearHighlight()

  if (showResumeHighlightFromCfi(saved.cfi)) return

  const match = /^tts:(\d+):(\d+)$/.exec(saved.cfi)
  if (!match) return
  const savedChapterIdx = parseInt(match[1]!, 10)
  const savedBlockIdx = parseInt(match[2]!, 10)
  void showResumeHighlightFromBlock(savedChapterIdx, savedBlockIdx, sectionIndex.value)
}

// The most recently loaded chapter document, used to re-mark the resume sentence
// after narration stops (foliate clears its own highlight on stop).
let currentChapterDoc: Document | null = null
let currentChapterSection: number | null = null

// The sentence statically highlighted to show where narration will resume from.
// Tracked so it can be cleared once foliate takes over highlighting on play.
let resumeNarrationHighlight: ResumeMark | null = null

function clearResumeNarrationHighlight() {
  if (resumeNarrationHighlight) {
    resumeNarrationHighlight.el.classList.remove(resumeNarrationHighlight.cls)
    resumeNarrationHighlight = null
  }
}

// On (re)load, mark the saved resume sentence in the freshly loaded chapter so the
// user can see where playback will pick up. No-op once narration lights an item:
// foliate owns the highlight then.
function showResumeNarrationHighlight(doc: Document, section: number | null) {
  clearResumeNarrationHighlight()
  if (mediaOverlay.currentFragment.value) return
  const position = getCurrentNarrationPos()
  const el = narratedElementIn(doc, position?.fragment, { docSection: section, section: position?.section })
  if (!el) return
  const cls = mediaActiveClass.value ?? MEDIA_OVERLAY_DEFAULT_ACTIVE_CLASS
  el.classList.add(cls)
  resumeNarrationHighlight = { el, cls }
}

function onChapterLoadHandler(doc: Document, viewEl: HTMLElement, section: number) {
  currentChapterDoc = doc
  currentChapterSection = section
  setFoliateSource(doc, viewEl)
  readerComfort.onChapterLoad(doc, section)
  readAlongTap.watchScroll()
  if (getMediaOverlay()) {
    injectMediaOverlayHighlightCss(doc, mediaActiveClass.value)
    showResumeNarrationHighlight(doc, section)
  }
}

function syncFoliateHighlightToCurrentBlock() {
  if (currentChapterIndex.value !== sectionIndex.value) {
    clearHighlight()
    return
  }
  highlightBlock(currentBlockIndex.value)
}

// Re-run the highlight sync whenever TTS becomes active, the chapter document
// reloads (foliateReady toggles), or the visible chapter changes. sectionIndex
// only changes on chapter boundaries, so this also catches the moment a TTS
// chapter navigation settles.
watch([isTtsActive, foliateReady, sectionIndex], () => {
  if (!isTtsActive.value || !foliateReady.value) {
    pendingTtsChapterNavigation.value = null
    return
  }
  syncFoliateHighlightToCurrentBlock()
})

watch([foliateReady, isTtsActive, sectionIndex, () => ttsPosition.savedPosition.value?.cfi], ([ready, active, , savedCfi], previous) => {
  if (!ready || active || !savedCfi) return
  // On explicit TTS stop/close, keep the current sentence highlight in place
  // instead of immediately re-resolving from persisted state.
  const wasActive = previous?.[1] ?? false
  if (wasActive && !active) return
  applySavedTtsResumeHighlight()
})

// Keep the Foliate overlay in lockstep with TTS block changes.
watch([currentChapterIndex, currentBlockIndex], async ([chapterIdx]) => {
  if (!isTtsActive.value || !foliateReady.value) return

  // Keep the visual reader chapter aligned with the TTS chapter before
  // highlighting; otherwise chapter rollover can jump backwards. The highlight
  // for the new chapter is applied by the foliateReady/sectionIndex watcher
  // once navigation settles and the new document's block ranges are ready.
  if (sectionIndex.value !== chapterIdx) {
    // Paused, the reader chose a chapter without text: the page stays there until Play.
    pageAwaitsSpeech = playbackState.value === 'paused'
    if (pageAwaitsSpeech) return
    if (pendingTtsChapterNavigation.value !== chapterIdx) {
      pendingTtsChapterNavigation.value = chapterIdx
      await goToSection(chapterIdx)
    }
    return
  }
  pendingTtsChapterNavigation.value = null
  syncFoliateHighlightToCurrentBlock()
})

let pageAwaitsSpeech = false
watch(playbackState, (state) => {
  if (!pageAwaitsSpeech || state === 'paused') return
  pageAwaitsSpeech = false
  if (isTtsActive.value && sectionIndex.value !== currentChapterIndex.value) void goToSection(currentChapterIndex.value)
})

/**
 * Nothing is narrated until a provider is configured, so an unset preference falls through to
 * whichever provider the server lists first rather than to a built-in default.
 */
async function resolveProviderAndVoice() {
  const effectivePrefs = await loadBookPreferences(bookId)
  const speed = effectivePrefs.speed ?? defaultSpeed.value ?? 1.0
  const resolvedProviderId = effectivePrefs.providerId ?? defaultProviderId.value ?? (await firstAvailableProviderId())
  if (!resolvedProviderId) return { providerId: '', voiceId: '', speed }

  let voiceId = effectivePrefs.voiceId ?? defaultVoiceId.value ?? ''
  if (!voiceId.trim()) {
    const voices = await getVoices(resolvedProviderId)
    voiceId = voices[0]?.id ?? ''
  }
  return { providerId: resolvedProviderId, voiceId, speed }
}

async function firstAvailableProviderId(): Promise<string | null> {
  const providers = await getProviders().catch(() => [])
  return providers[0]?.id ?? null
}

async function buildTtsBook(): Promise<{
  bookId: number
  bookFileId: number
  title: string
  author: string | null
  coverUrl: string | null
  totalChapters: number
} | null> {
  if (!bookMeta.value) {
    toast.error(t('reader.toast.metadataNotLoaded'))
    return null
  }
  return {
    bookId,
    bookFileId: fileId,
    title: bookMeta.value.title ?? chapterTitle.value ?? 'Book',
    author: bookMeta.value.authors?.[0]?.name ?? null,
    coverUrl: bookMeta.value.coverSource ? coverUrl(bookId, 'cover', bookMeta.value.coverVersion, 'audio') : null,
    totalChapters: totalSections.value,
  }
}

async function handleStartTts() {
  if (!ensureTtsAvailable()) return
  primeAudioContext()

  showSettings.value = false
  showTapZones.value = false
  hideOverlays(true)

  if (isTtsActive.value) {
    setMiniPlayerExpanded(true)
    return
  }

  await ttsPosition.loadPosition(fileId)
  if (ttsPosition.savedPosition.value?.cfi) {
    showTtsResumePrompt.value = true
    await nextTick()
    applySavedTtsResumeHighlight()
    return
  }

  await handlePlayFromCurrentPage()
}

// The headphones button drives embedded narration when the book has media
// overlays, otherwise it falls back to synthesized TTS.
function handleStartListen() {
  if (isMediaOverlayAvailable.value) {
    void handleStartMediaOverlay()
    return
  }
  void handleStartTts()
}

const narrationPosKey = `bo:mo-pos:${fileId}`

function saveNarrationPos(section: number, fragment: string) {
  try {
    localStorage.setItem(narrationPosKey, JSON.stringify({ section, fragment, updatedAt: Date.now() }))
  } catch {
    // localStorage may be unavailable (private mode); resume is best-effort.
  }
}

function loadSavedNarrationPos(): { section: number; fragment: string } | null {
  try {
    const raw = localStorage.getItem(narrationPosKey)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (typeof parsed?.section === 'number' && typeof parsed?.fragment === 'string') return parsed
  } catch {
    // Ignore malformed/blocked storage.
  }
  return null
}

function hasAnyServerProgress(): boolean {
  return (
    !!progress.cfi.value ||
    progress.pageNumber.value != null ||
    progress.percentage.value > 0 ||
    (progress.positionSeconds.value != null && progress.positionSeconds.value > 0) ||
    !!progress.mediaOverlayFragment.value ||
    progress.mediaOverlaySectionIndex.value != null
  )
}

function getCurrentNarrationPos(): MediaOverlayResumePosition | null {
  if (progress.mediaOverlayFragment.value && progress.mediaOverlaySectionIndex.value !== null) {
    return { section: progress.mediaOverlaySectionIndex.value, fragment: progress.mediaOverlayFragment.value }
  }
  return null
}

async function loadMediaOverlayPlaylist(): Promise<EpubMediaOverlayPlaylist | null> {
  if (!mediaOverlayPlaylistPromise) {
    mediaOverlayPlaylistPromise = api(`/api/v1/epub/${bookId}/media-overlay?fileId=${fileId}`)
      .then((res) => (res.ok ? (res.json() as Promise<EpubMediaOverlayPlaylist>) : null))
      .catch(() => null)
  }
  return mediaOverlayPlaylistPromise
}

async function resolveSavedNarrationPos(): Promise<MediaOverlayResumePosition | null> {
  const current = getCurrentNarrationPos()
  if (current) return current

  if (progress.mediaOverlayFragment.value || (progress.positionSeconds.value != null && progress.positionSeconds.value > 0)) {
    const playlist = await loadMediaOverlayPlaylist()
    if (playlist) {
      const resolved = resolveMediaOverlayResume(playlist, {
        fragment: progress.mediaOverlayFragment.value,
        sectionIndex: progress.mediaOverlaySectionIndex.value,
        positionSeconds: progress.positionSeconds.value,
      })
      if (resolved) {
        progress.setMediaOverlayProgress(resolved.fragment, resolved.section, progress.positionSeconds.value)
        saveNarrationPos(resolved.section, resolved.fragment)
        return resolved
      }
    }
  }

  if (hasAnyServerProgress()) return null

  const local = loadSavedNarrationPos()
  if (local) {
    progress.setMediaOverlayProgress(local.fragment, local.section)
    return local
  }
  return null
}

// Persist the exact narrated sentence so playback can resume there after reload.
watch([mediaOverlay.currentFragment, mediaOverlay.currentSectionIndex], ([fragment, narratedSection]) => {
  if (!mediaOverlay.isActive.value || !fragment || narratedSection === null) return
  releaseResumeMark(resumeNarrationHighlight, fragmentId(fragment))
  resumeNarrationHighlight = null
  relocationSource = 'narration'
  saveNarrationPos(narratedSection, fragment)
  progress.setMediaOverlayProgress(fragment, narratedSection)
})

// When narration is stopped (mini player closed), foliate clears its highlight.
// Re-mark the last sentence so the resume point stays visible.
watch(
  () => mediaOverlay.isActive.value,
  (active, wasActive) => {
    if (wasActive && !active && currentChapterDoc) showResumeNarrationHighlight(currentChapterDoc, currentChapterSection)
  },
)

// Starts media-overlay narration in `sectionIdx` at the first <par> that
// `matches` accepts; if none plays, it falls back to the start of the section
// instead of staying silent.
async function beginNarration(sectionIdx: number, matches: ((item: { text: string }) => boolean) | null) {
  const startId = ++mediaOverlayStartId
  const mo = getMediaOverlay()
  if (!mo) {
    toast.error(t('reader.toast.noEmbeddedNarration'))
    return
  }
  mediaOverlay.prime(mo)
  const book = await buildTtsBook()
  if (!book) return

  clearResumeNarrationHighlight()

  relocationSource = 'narration'
  readerComfort.beforeNarration()

  const continuing = mediaOverlay.isActive.value
  const started = await mediaOverlay.start(
    mo,
    () => startMediaOverlayWithFallback(mo, sectionIdx, matches, () => startId === mediaOverlayStartId && mediaOverlay.isActive.value),
    book,
    narrationSessionOptions(),
  )
  const outcome = {
    started,
    continuing,
    current: startId === mediaOverlayStartId,
    active: mediaOverlay.isActive.value,
    failed: mediaOverlay.errorCode.value !== null,
  }
  if (!nothingToNarrate(outcome)) return
  mediaOverlay.stop()
  toast.info(t('reader.narration.nothingToNarrate'))
}

function narrationSessionOptions() {
  return {
    durationSeconds: bookMeta.value?.files.find((file) => file.id === fileId)?.mediaOverlay?.durationSeconds ?? null,
    chapterTitle: async (fragment: string) => (await getLocationContext(fragment)).chapterTitle,
  }
}

// The narration player shows as soon as a book with narration opens, paused at the saved narration
// place (or the first narrated sentence on the page), so Play, the skips and the text taps are there
// without the toolbar. Nothing loads or plays until one of them is used.
async function showNarrationPlayerOnOpen(saved: MediaOverlayResumePosition | null) {
  const mo = getMediaOverlay()
  const shows = showsNarrationPlayerOnOpen({
    narrationAvailable: isMediaOverlayAvailable.value,
    openFailed: error.value !== null,
    sessionOpen: mediaOverlay.isActive.value,
    speechActive: isActive.value,
  })
  if (!mo || !shows) return
  const book = await buildTtsBook()
  if (!book || mediaOverlay.isActive.value) return
  const visible = saved ? null : getVisibleRange()
  const section = saved?.section ?? sectionIndex.value
  const filter = saved ? (item: { text: string }) => item.text === saved.fragment : visible ? mediaOverlayEntriesOverlapping(visible) : undefined
  readerComfort.beforeNarration()
  await mediaOverlay.cue(mo, () => mo.cue(section, filter), book, narrationSessionOptions())
}

async function handleStartMediaOverlay() {
  showSettings.value = false
  showTapZones.value = false
  hideOverlays(true)

  if (mediaOverlay.isActive.value && !mediaOverlay.hasEnded.value) {
    mediaOverlay.toggle()
    return
  }

  mediaOverlay.prime(getMediaOverlay())
  const saved = await resolveSavedNarrationPos()
  if (saved) {
    await beginNarration(saved.section, (item) => item.text === saved.fragment)
    return
  }

  // No saved sentence: start from the first narrated sentence on the current page.
  const visible = getVisibleRange()
  await beginNarration(sectionIndex.value, visible ? mediaOverlayEntriesOverlapping(visible) : null)
}

async function handleReadFromHere() {
  if (!ensureTtsAvailable()) return
  const range = selection.selectionRange.value

  // Embedded narration takes precedence: play the pre-recorded audio from the
  // selected sentence rather than synthesizing TTS.
  if (isMediaOverlayAvailable.value) {
    selection.dismiss()
    showSettings.value = false
    showTapZones.value = false
    hideOverlays(true)
    await beginNarration(sectionIndex.value, range ? mediaOverlayEntriesOverlapping(range) : null)
    return
  }

  primeAudioContext()
  selection.dismiss()
  const book = await buildTtsBook()
  if (!book) return
  try {
    const { providerId, voiceId, speed } = await resolveProviderAndVoice()
    if (!voiceId.trim()) {
      toast.error(t('reader.toast.noTtsVoices'))
      return
    }
    const chapterIdx = sectionIndex.value
    // Map the selection directly to its paragraph index. The block ranges come
    // from the same segmentation the server uses, so this index matches the
    // audio block exactly - no fuzzy text matching.
    const blockIndex = range ? getBlockIndexForRange(range) : -1
    const startBlock = blockIndex >= 0 ? blockIndex : 0
    await startPlayback(book, providerId, voiceId, speed, (chapterIndex) => getServerTextBlocks(fileId, chapterIndex), chapterIdx, startBlock)
  } catch {
    toast.error(t('reader.toast.ttsStartFailed'))
  }
}

async function handleResumeTts() {
  if (!ensureTtsAvailable()) return
  primeAudioContext()
  showTtsResumePrompt.value = false
  const saved = ttsPosition.savedPosition.value
  if (!saved) {
    await handleStartTts()
    return
  }
  const match = /^tts:(\d+):(\d+)$/.exec(saved.cfi)
  const chapterIdx = match ? parseInt(match[1]!, 10) : (saved.chapterIndex ?? sectionIndex.value)
  const blockIdx = match ? parseInt(match[2]!, 10) : 0
  const book = await buildTtsBook()
  if (!book) return
  try {
    const { providerId, voiceId, speed } = await resolveProviderAndVoice()
    if (!voiceId.trim()) {
      toast.error(t('reader.toast.noTtsVoices'))
      return
    }
    await startPlayback(book, providerId, voiceId, speed, (chapterIndex) => getServerTextBlocks(fileId, chapterIndex), chapterIdx, blockIdx)
  } catch {
    toast.error(t('reader.toast.ttsResumeFailed'))
  }
}

function dismissResumePrompt() {
  showTtsResumePrompt.value = false
  clearHighlight()
}

async function handleClearSavedTtsPosition() {
  if (clearingSavedTtsPosition.value) return
  clearingSavedTtsPosition.value = true
  try {
    await ttsPosition.clearPosition(fileId)
    showTtsResumePrompt.value = false
    clearHighlight()
  } catch {
    toast.error(t('reader.toast.ttsClearPositionFailed'))
  } finally {
    clearingSavedTtsPosition.value = false
  }
}

async function handlePlayFromCurrentPage() {
  if (!ensureTtsAvailable()) return
  primeAudioContext()
  showTtsResumePrompt.value = false
  const book = await buildTtsBook()
  if (!book) return
  try {
    const { providerId, voiceId, speed } = await resolveProviderAndVoice()
    if (!voiceId.trim()) {
      toast.error(t('reader.toast.noTtsVoices'))
      return
    }
    const chapterIdx = sectionIndex.value
    // The range cached from the last relocate event is the most reliable source
    // of the currently visible position; map it to its paragraph index.
    const blockIndex = getBlockIndexForRange(getVisibleRange())
    const startBlock = blockIndex >= 0 ? blockIndex : 0
    await startPlayback(book, providerId, voiceId, speed, (chapterIndex) => getServerTextBlocks(fileId, chapterIndex), chapterIdx, startBlock)
  } catch {
    toast.error(t('reader.toast.ttsStartFailed'))
  }
}

function onRelocateHandler(detail: RelocateDetail) {
  progress.onRelocate(detail, relocationSource)
  onActivity()
  bookmarks.setCfi(detail?.cfi ?? null)
  toc.setActiveHref(detail?.tocItem?.href ?? '')
  readerComfort.onRelocate(detail?.range, detail?.reason)
  const renderer = getRenderer()
  if (renderer) {
    updateHeadsFeet(renderer, activeMode.value)
  }
}

function onApplyStylesHandler(renderer: FoliateRenderer) {
  layOutRenderer(renderer)
}

// Read-along may show a paginated book scrolled, and large text may need fewer columns. Both are
// layout only: the saved settings stay as they are. A book shown with its own styles still gets
// the scrolled view, since that is what keeps the narrated line in place.
function layOutRenderer(renderer: FoliateRenderer) {
  look.styleRenderer(renderer, readerComfort.rendererOptions())
}

function reapplyRenderer() {
  const renderer = getRenderer()
  if (renderer) layOutRenderer(renderer)
}

// A reader left open while another device reads on would save its old page over the newer one at
// its next turn. Coming back to the tab asks the server first, and the reader chooses, as on iOS.
const NEWER_POSITION_CHECK_INTERVAL_MS = 5000
let lastNewerPositionCheckAt = 0
const newerPosition = ref<NewerPosition | null>(null)
const newerPositionLocalPercentage = ref(0)

async function offerNewerPosition() {
  if (document.visibilityState !== 'visible' || initialNavigationPending.value || newerPosition.value) return
  if (mediaOverlay.isPlaying.value || isTtsActive.value) return
  const now = Date.now()
  if (now - lastNewerPositionCheckAt < NEWER_POSITION_CHECK_INTERVAL_MS) return
  lastNewerPositionCheckAt = now
  const newer = await progress.checkForNewerPosition().catch(() => null)
  if (!newer || newerPosition.value) return
  newerPositionLocalPercentage.value = progress.percentage.value
  newerPosition.value = newer
}

async function narrationSecondsAt(fragment: string, section: number | null): Promise<number | null> {
  const playlist = await loadMediaOverlayPlaylist()
  return playlist ? mediaOverlayFragmentSeconds(playlist, fragment, section) : null
}

let resumeNarrationAfterStay = false
let askedOverNarration = false

/** A narration save held back because another device sent narration well behind it: pause and ask. */
function handleNarrationMovedBack(newer: NewerPosition) {
  if (newerPosition.value) return
  askedOverNarration = true
  if (mediaOverlay.isPlaying.value) {
    mediaOverlay.pause()
    resumeNarrationAfterStay = true
  }
  newerPositionLocalPercentage.value = progress.percentage.value
  newerPosition.value = newer
}

/** The server kept another device's newer position instead of this save: pause and ask. */
function handleSaveSuperseded(newer: NewerPosition, source: 'text' | 'narration') {
  if (newerPosition.value) return
  askedOverNarration = source === 'narration'
  if (mediaOverlay.isPlaying.value) {
    mediaOverlay.pause()
    resumeNarrationAfterStay = true
  }
  newerPositionLocalPercentage.value = progress.percentage.value
  newerPosition.value = newer
}

// Read-along resumed after a long pause may be on a device another one has since read past.
// Ask the server as it starts again, before the next save could carry the old sentence over.
const NARRATION_RESUME_CHECK_AFTER_MS = 30_000
let narrationPausedAt: number | null = null

watch(
  () => mediaOverlay.isPlaying.value,
  (playing) => {
    if (!playing) {
      narrationPausedAt = Date.now()
      return
    }
    const pausedFor = narrationPausedAt === null ? 0 : Date.now() - narrationPausedAt
    narrationPausedAt = null
    if (pausedFor >= NARRATION_RESUME_CHECK_AFTER_MS) void offerNewerPositionOnResume()
  },
)

async function offerNewerPositionOnResume() {
  if (newerPosition.value) return
  const newer = await progress.checkForNewerPosition().catch(() => null)
  if (!newer || newerPosition.value) return
  handleSaveSuperseded(newer, 'narration')
}

function handleFollowNewerPosition() {
  const newer = newerPosition.value
  newerPosition.value = null
  resumeNarrationAfterStay = false
  askedOverNarration = false
  if (newer) void goToNewerPosition(newer)
}

function handleStayAtCurrentPosition() {
  const newer = newerPosition.value
  newerPosition.value = null
  if (newer) void progress.keepCurrentPosition(newer, askedOverNarration ? 'narration' : 'text')
  if (resumeNarrationAfterStay) mediaOverlay.resume()
  resumeNarrationAfterStay = false
  askedOverNarration = false
}

async function goToNewerPosition(newer: NewerPosition) {
  relocationSource = 'text'
  await progress.adoptNewerPosition(newer, async () => {
    // A paused narration resumes from its own sentence, so it gives way to the one adopted.
    if (mediaOverlay.isActive.value) mediaOverlay.stop()
    try {
      if (progress.cfi.value) await goTo(progress.cfi.value)
      else await goToFraction(newer.percentage / 100)
    } catch {
      toast.error(t('reader.toast.newerPositionError'))
    }
  })
  const narration = getCurrentNarrationPos()
  if (narration) saveNarrationPos(narration.section, narration.fragment)
}

function handleReaderReturn() {
  void offerNewerPosition()
  if (document.visibilityState === 'visible') void refreshMarks()
}

onMounted(() => {
  document.addEventListener('visibilitychange', handleReaderReturn)
  window.addEventListener('focus', handleReaderReturn)
})

function onMiddleTapHandler() {
  handleMiddleTap()
}

function canRunManualNavigation(): boolean {
  if (initialNavigationPending.value) return false

  if (!isNavigationLocked.value) {
    relocationSource = 'text'
    return true
  }

  const now = Date.now()
  if (now - lastNavigationBlockedToastAt.value >= 1200) {
    lastNavigationBlockedToastAt.value = now
    toast.info(t(mediaOverlay.isActive.value ? 'reader.toast.pauseNarrationToNavigate' : 'reader.toast.pauseTtsToNavigate'))
  }

  return false
}

function handleBlockedPageInteraction() {
  canRunManualNavigation()
}

function handleBlockedPointerDown(e: PointerEvent) {
  readAlongTap.layerPointerDown(e)
}

async function handleBlockedPointerUp(e: PointerEvent) {
  if (!(await readAlongTap.layerPointerUp(e))) handleBlockedPageInteraction()
}

const {
  loading,
  error,
  open,
  goTo,
  goToFraction,
  goToSection,
  getSectionFractions,
  getChapters,
  getLocationContext,
  resolveTarget,
  getRenderer,
  addAnnotation,
  addAnnotations,
  deleteAnnotation,
  redrawAnnotation,
  setTextSelectedHandler,
  setSelectionInteractionStartHandler,
  setAnnotationClickHandler,
  view: foliateView,
  bookLanguage,
  isFixedLayout,
  hasMediaOverlay,
  getMediaOverlay,
  mediaActiveClass,
  redrawAnnotations,
  setTextTapHandler,
} = useFoliate(() => containerRef.value, onRelocateHandler, onApplyStylesHandler, onMiddleTapHandler, onChapterLoadHandler, canRunManualNavigation)

const readerComfort = useReaderComfort({
  bookSettings,
  readerState,
  mediaOverlay,
  shouldApplyStyles,
  pageColoured,
  isFixedLayout,
  containerRef,
  foliateView,
  getRenderer,
  mediaActiveClass,
  redrawAnnotations,
  applyLook: (partial) => void applyUpdate(partial),
  reapplyRenderer,
  goTo: (target) => goTo(target),
  speech: {
    active: () => isTtsActive.value,
    playing: () => isTtsActive.value && playbackState.value === 'playing',
    element: () =>
      foliateReady.value && currentChapterIndex.value === sectionIndex.value ? spokenBlockOf(blockStart(currentBlockIndex.value)) : null,
  },
})

const lyricsFontFamily = computed(() => {
  const family = state.value.fontFamily
  return family && isCustomFontCssFamily(family) ? `'${family}', sans-serif` : family
})

const lyrics = useLyricsChapter({
  active: () => readerComfort.lyricsActive.value,
  sectionIndex: () => mediaOverlay.currentSectionIndex.value,
  fragment: () => mediaOverlay.currentFragment.value,
  narratedChapter: () => getMediaOverlay()?.narratedChapter() ?? null,
})
const lyricsFollowPaused = ref(false)
watch(readerComfort.lyricsActive, () => (lyricsFollowPaused.value = false))
const showBackToNarration = computed(() => readerComfort.showBackToNarration.value || (readerComfort.lyricsActive.value && lyricsFollowPaused.value))
const lyricsHighlight = computed(() =>
  lyricsHighlightCss({
    comfort: readerComfort.comfort.value,
    themeHighlight: readerState.currentTheme.value.highlight ?? null,
    page: { fg: activeMode.value.fg, bg: activeMode.value.bg, link: activeMode.value.link },
  }),
)

function jumpToLyricsLine(fragment: string) {
  const section = lyrics.chapter.value?.sectionIndex ?? null
  const id = fragmentId(fragment)
  if (section === null || !id) return
  void beginNarration(section, (item) => fragmentId(item.text) === id)
}

const { goToChapter } = useGoToChapter({
  navigate: navigateToTarget,
  getMediaOverlay,
  getRenderer,
  resolveTarget,
  speechActive: () => isTtsActive.value,
  blockIndexForRange: getBlockIndexForRange,
  onMoved: readerComfort.releaseFollow,
  onNothingFollows: () => toast.info(t('reader.narration.nothingToNarrate')),
})

const readAlongTap = useReadAlongTap({
  getMediaOverlay,
  getRenderer,
  lyricsOpen: () => readerComfort.lyricsActive.value,
  onMove: () => {
    relocationSource = 'narration'
    const wasHeld = readerComfort.followPaused.value
    readerComfort.releaseFollow()
    return () => {
      if (wasHeld) readerComfort.holdFollow()
    }
  },
})

function handleBackToNarration() {
  if (readerComfort.lyricsActive.value) lyricsFollowPaused.value = false
  else void readerComfort.resumeFollow()
}

const {
  isSaving: isSavingAnnotation,
  handleHighlight,
  handleOpenNoteDialog,
  handleSaveNote,
  handleDeleteAnnotation: deleteReaderAnnotation,
} = useReaderAnnotationActions({
  bookId,
  fileId,
  chapterTitle,
  annotations,
  selection,
  addAnnotation,
  redrawAnnotation,
  deleteAnnotation,
})

const marksDrawn = ref(false)
const { refreshMarks } = useReaderMarksRefresh({
  bookId,
  fileId,
  annotations,
  bookmarks,
  canRefresh: () => marksDrawn.value && !isSavingAnnotation.value && !initialNavigationPending.value,
  addAnnotation,
  redrawAnnotation,
  deleteAnnotation,
})

function handleTextSelected(detail: SelectionDetail) {
  const match = findMatchingCfiRange(annotations.annotations.value, detail.cfi)
  selection.show(detail, match?.id ?? null)
}

function handleAnnotationClick(cfi: string, getAnchor: SelectionDetail['getAnchor']) {
  const ann = annotations.annotations.value.find((a) => a.cfi === cfi)
  if (!ann) return
  selection.show({ text: ann.text, cfi, range: null, getAnchor }, ann.id)
}

function handleSelectionInteractionStart() {
  readAlongTap.noteSelectionInteraction(selection.visible.value)
  selection.dismiss()
}

setTextSelectedHandler(handleTextSelected)
setSelectionInteractionStartHandler(handleSelectionInteractionStart)
setTextTapHandler(readAlongTap)
setAnnotationClickHandler(handleAnnotationClick)

onUnmounted(clearFoliateSource)

onMounted(async () => {
  if (isSpecializedReader) return

  if (isTtsAvailable) void loadUserPreferences().catch(() => {})

  await customFonts.fetchAllFonts()
  await refreshFontFaces()

  await progress.load()

  await bookSettings.load()
  const effective = bookSettings.effective.value as EpubReaderSettings
  if (effective.footerDisplayMode !== undefined) {
    footerMode.value = effective.footerDisplayMode
  }
  look.loadSaved()

  const deepLinkCfi = typeof route.query.cfi === 'string' ? route.query.cfi : null
  const hadProgress = progress.percentage.value > 0
  const resumeTarget = resolveReaderResumeTarget(deepLinkCfi ? undefined : route.query.checkpoint, progress.cfi.value, progress.percentage.value)
  const savedNarration = await resolveSavedNarrationPos()
  await open(bookId, fileId, fileFormat, {
    cfi: resumeTarget.cfi,
    fallbackFraction: resumeTarget.fraction,
    fixedLayoutSpread: state.value.fixedLayoutSpread,
    mediaOverlayFragment: savedNarration?.fragment,
    mediaOverlaySectionIndex: savedNarration?.section,
  })
  setChapters(getChapters())
  sectionFractions.value = getSectionFractions()
  await bookmarks.load(bookId, fileId)
  await annotations.load(bookId, fileId)
  if (bookmarks.loadError.value || annotations.loadError.value) toast.error(t('reader.toast.marksLoadFailed'))
  const drawableAnnotations = annotations.annotations.value.filter((a): a is typeof a & { cfi: string } => a.cfi != null)
  if (drawableAnnotations.length > 0) {
    addAnnotations(
      drawableAnnotations.map((a) => ({
        cfi: a.cfi,
        color: a.color,
        style: a.style,
      })),
    )
  }
  marksDrawn.value = true
  void hydrateSidebarLocationMeta()

  if (deepLinkCfi) {
    try {
      await goTo(deepLinkCfi)
    } catch {
      toast.error(t('reader.toast.linkedHighlightError'))
    }
  }

  initialNavigationPending.value = error.value !== null
  void showNarrationPlayerOnOpen(savedNarration)

  const resumedPercentage = resumeTarget.checkpointPercentage ?? (hadProgress ? progress.percentage.value : null)
  if (resumedPercentage !== null) {
    const pct = Math.round(resumedPercentage)
    const label = chapterTitle.value || t('reader.chapterNumber', { number: sectionIndex.value + 1 })
    toast.info(t('reader.toast.resumed', { pct, label }), { duration: 2500 })
  }

  if (isTtsAvailable) {
    // Load saved TTS position and show its marker immediately on open.
    await ttsPosition.loadPosition(fileId)
    if (ttsPosition.hasSavedPosition.value) {
      await nextTick()
      applySavedTtsResumeHighlight()
    }
  }
})

async function reopenEpubAtCurrentLocation() {
  const fallbackFraction = fraction.value > 0 ? fraction.value : progress.percentage.value > 0 ? progress.percentage.value / 100 : undefined
  await open(bookId, fileId, fileFormat, null, fallbackFraction, {
    fixedLayoutSpread: state.value.fixedLayoutSpread,
  })
  setChapters(getChapters())
  sectionFractions.value = getSectionFractions()
}

watch(
  () => footerMode.value,
  (mode) => {
    look.saveFooterMode(mode)
    const renderer = getRenderer()
    if (renderer) {
      updateHeadsFeet(renderer, activeMode.value)
    }
  },
)

function setSettingsOpen(open: boolean) {
  showSettings.value = open
}

watch(showSettings, (open) => {
  setVisibilityLock(open)
})

watch(
  () => isNavigationLocked.value,
  (locked) => {
    if (!locked) return
    selection.dismiss()
    showDictionary.value = false
    showTranslation.value = false
  },
)

watch(
  () => isOverlayFooterVisible.value,
  (visible) => {
    setReaderFooterVisible(visible)
  },
  { immediate: true },
)

// Only the selected family is held in memory, so the blob URLs backing the injected
// CSS have to be refreshed whenever either the selection or the font list changes.
async function refreshFontFaces() {
  await customFonts.ensureCssFamilyLoaded(state.value.fontFamily)
  setFontFaceCSS(customFonts.generateFontFaceCSS() + comfortFontFaceCssFor(state.value.fontFamily))
  const renderer = getRenderer()
  if (renderer && shouldApplyStyles.value) layOutRenderer(renderer)
}

watch(() => [customFonts.fonts.value, customFonts.serverFonts.value], refreshFontFaces)

watch(() => state.value.fontFamily, refreshFontFaces)

function handleDeleteAnnotation(id: number) {
  void deleteReaderAnnotation(id)
  selection.dismiss()
}

function handleSidebarDeleteAnnotation(id: number) {
  void deleteReaderAnnotation(id)
}

async function handleSidebarDeleteBookmark(id: number) {
  if (!(await bookmarks.remove(bookId, id))) toast.error(t('reader.toast.bookmarkDeleteFailed'))
}

async function handleSidebarEditBookmark(id: number, title: string, note: string | null) {
  if (!(await bookmarks.update(bookId, id, { title, note }))) toast.error(t('reader.toast.bookmarkUpdateFailed'))
}

function getSidebarCfiTargets(): string[] {
  const targets = new Set<string>()
  for (const bm of bookmarks.bookmarks.value) {
    if (bm.cfi) targets.add(bm.cfi)
  }
  for (const ann of annotations.annotations.value) {
    if (ann.cfi) targets.add(ann.cfi)
  }
  return Array.from(targets)
}

function pruneSidebarLocationMeta(targets: string[]) {
  const targetSet = new Set(targets)
  const next: Record<string, { chapterTitle: string | null; percentage: number | null }> = {}
  for (const [cfiKey, meta] of Object.entries(sidebarLocationMetaByCfi.value)) {
    if (targetSet.has(cfiKey)) {
      next[cfiKey] = meta
    }
  }
  if (Object.keys(next).length === Object.keys(sidebarLocationMetaByCfi.value).length) return
  sidebarLocationMetaByCfi.value = next
}

function toSidebarLocationMeta(context: FoliateLocationContext): {
  chapterTitle: string | null
  percentage: number | null
} {
  const percentage =
    typeof context.fraction === 'number' && Number.isFinite(context.fraction) ? Math.max(0, Math.min(100, Math.round(context.fraction * 100))) : null
  return { chapterTitle: context.chapterTitle, percentage }
}

async function hydrateSidebarLocationMeta() {
  const targets = getSidebarCfiTargets()
  pruneSidebarLocationMeta(targets)
  if (targets.length === 0) return

  const unresolved = targets.filter((target) => !sidebarLocationMetaByCfi.value[target])
  if (unresolved.length === 0) return

  const requestSeq = ++sidebarLocationResolveSeq
  const entries = await Promise.all(
    unresolved.map(async (target) => {
      try {
        const context = await getLocationContext(target)
        return [target, toSidebarLocationMeta(context)] as const
      } catch {
        return [target, { chapterTitle: null, percentage: null }] as const
      }
    }),
  )

  if (requestSeq !== sidebarLocationResolveSeq) return
  sidebarLocationMetaByCfi.value = {
    ...sidebarLocationMetaByCfi.value,
    ...Object.fromEntries(entries),
  }
}

function onSearchQuery(q: string) {
  if (!foliateView.value) return
  doSearch(foliateView.value as FoliateView, q)
}

async function openSearchWithText(text: string) {
  selection.dismiss()
  searchInitialQuery.value = text
  showSearch.value = true
  await nextTick()
  onSearchQuery(text)
}

function onSearchClear() {
  clearSearch(foliateView.value as FoliateView | null)
}

function navigateToTarget(target: string | number) {
  if (!canRunManualNavigation()) return undefined
  return goTo(target)
}

function navigateToFraction(targetFraction: number) {
  if (!canRunManualNavigation()) return undefined
  return goToFraction(targetFraction)
}

function navigateToSection(targetSection: number) {
  if (!canRunManualNavigation()) return undefined
  return goToSection(targetSection)
}

function navigatePreviousSection() {
  navigateToSection(sectionIndex.value - 1)
}

function navigateNextSection() {
  navigateToSection(sectionIndex.value + 1)
}

function navigateSearch(cfiTarget: string) {
  navigateToTarget(cfiTarget)
}

function closeSidebarAfterNavigation() {
  if (shouldCloseAfterNavigation()) {
    closeSidebar()
  }
}

async function navigateFromSidebar(cfiTarget: string) {
  const goToPromise = navigateToTarget(cfiTarget)
  if (!goToPromise) return
  const navigated = await Promise.resolve(goToPromise)
    .then(() => true)
    .catch(() => false)
  if (!navigated) return
  closeSidebarAfterNavigation()
}

function navigateAnnotationChapterFromSidebar(chapterIndex: number) {
  const goToPromise = navigateToSection(chapterIndex)
  if (!goToPromise) return
  void Promise.resolve(goToPromise)
    .then(() => {
      closeSidebarAfterNavigation()
    })
    .catch(() => undefined)
}

function navigateChapterFromSidebar(href: string) {
  void goToChapter(href)
    ?.then(closeSidebarAfterNavigation)
    .catch(() => undefined)
}

function closeSearch() {
  onSearchClear()
  searchInitialQuery.value = ''
  showSearch.value = false
}

watch(showSidebar, (open) => {
  if (open) {
    void hydrateSidebarLocationMeta()
  }
})

watch(isSidebarPinned, (pinned, wasPinned) => {
  if (wasPinned && !pinned && !canPinSidebar.value) closeSidebar()
})

watch(
  () => [bookmarks.bookmarks.value.map((bm) => bm.cfi).join('|'), annotations.annotations.value.map((ann) => ann.cfi).join('|')],
  () => {
    if (showSidebar.value) {
      void hydrateSidebarLocationMeta()
    }
  },
)

onUnmounted(() => {
  document.removeEventListener('visibilitychange', handleReaderReturn)
  window.removeEventListener('focus', handleReaderReturn)
  mediaOverlayStartId++
  setReaderFooterVisible(false)
  mediaOverlay.stop()
})
</script>

<template>
  <PdfV4ReaderView v-if="isPdfFormat" :bookId="bookId" :fileId="fileId" :peek-mode="isPeekMode" />
  <CbzReaderView v-else-if="isComicFormat" :bookId="bookId" :fileId="fileId" :peek-mode="isPeekMode" :source="pageImageSource" />
  <AudiobookReaderView v-else-if="isAudioFormat" :bookId="bookId" :fileId="fileId" :peek-mode="isPeekMode" />
  <div v-else class="fixed inset-0 flex overflow-hidden" :style="{ background: activeMode.bg, colorScheme: pageIsDark ? 'dark' : 'light' }">
    <div class="relative isolate flex min-w-0 flex-1 flex-col">
      <ReaderHeader
        :chapterTitle="chapterTitle"
        :isBookmarked="bookmarks.isCurrentCfiBookmarked.value"
        :settings-open="showSettings"
        :footerMode="footerMode"
        :peek-mode="isPeekMode"
        :isTtsActive="isTtsActive || (mediaOverlay.isActive.value && mediaOverlay.isPlaying.value)"
        :isTtsAvailable="isTtsAvailable"
        :isMediaOverlay="isMediaOverlayAvailable"
        :isPinned="isPinned"
        :showTapZones="showTapZones"
        class="transition-all duration-300 motion-reduce:transition-none"
        :class="showReaderHeader ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-full pointer-events-none'"
        :inert="!showReaderHeader"
        @back="goBack"
        @toggleSidebar="toggleSidebar"
        @toggleSearch="toggleSearch"
        @toggleBookmark="handleToggleBookmark"
        @update:settings-open="setSettingsOpen"
        @toggleFullscreen="toggleFullscreen"
        @toggleHelp="toggleHelpModal"
        @cycleFooterMode="cycleFooterMode"
        @startReading="startTrackedReading"
        @startTts="handleStartListen"
        @togglePin="togglePinned"
        @toggleTapZones="toggleTapZones"
      >
        <template #settingsPanel>
          <ReaderSettingsPanel
            :state="state"
            :customFonts="customFonts"
            :is-fixed-layout="isFixedLayout"
            :can-reset="bookSettings.isCustomized.value"
            :toolbar-pinned-by-default="toolbarPinnedByDefault"
            :toolbar-pinned="isPinned"
            :comfort="readerComfort.comfort.value"
            :has-read-along="isMediaOverlayAvailable"
            @update-comfort="readerComfort.updateComfort"
            @preset="readerComfort.applyPreset"
            @update="applyUpdate"
            @reset="resetSettings"
            @update:toolbar-pinned-by-default="setToolbarPinnedByDefault"
            @toggle-toolbar-pin="togglePinned"
          />
        </template>
      </ReaderHeader>

      <div v-if="loading" class="absolute inset-0 flex items-center justify-center z-10 bg-background">
        <div class="flex flex-col items-center gap-3">
          <div class="w-8 h-8 rounded-full border-2 border-primary border-t-transparent animate-spin" />
          <p class="text-sm text-muted-foreground">
            {{ t('reader.loadingBook') }}
          </p>
        </div>
      </div>

      <div v-if="error && !loading" class="absolute inset-0 flex items-center justify-center z-10 p-8 bg-background">
        <div class="text-center max-w-sm">
          <p class="text-sm font-medium mb-2 text-foreground">
            {{ t('reader.failedToLoadBook') }}
          </p>
          <p class="text-xs text-muted-foreground">{{ error }}</p>
        </div>
      </div>

      <div class="relative min-h-0 flex-1" :class="{ 'mt-3': isPinned }">
        <div ref="containerRef" class="absolute inset-0" />
        <Transition name="bookmark-fade">
          <div v-if="bookmarks.isCurrentCfiBookmarked.value" class="pointer-events-none absolute start-8 top-0 z-30" aria-hidden="true">
            <div class="h-14 w-7 bg-primary" style="clip-path: polygon(0 0, 100% 0, 100% 100%, 50% 80%, 0 100%)" />
          </div>
        </Transition>
        <ReaderComfortOverlays
          :band="readerComfort.rulerBand.value"
          :page-bg="readerComfort.veilColour.value"
          :page-fg="readerComfort.veilInk.value"
          :show-back-to-narration="showBackToNarration"
          @back-to-narration="handleBackToNarration"
        />
      </div>
      <ReadAlongLyrics
        v-if="readerComfort.lyricsActive.value"
        v-model:follow-paused="lyricsFollowPaused"
        :chapter="lyrics.chapter.value"
        :current-fragment="mediaOverlay.currentFragment.value"
        :current-sentence-fragment="mediaOverlay.currentSentenceFragment.value"
        :position="readerComfort.comfort.value.readAlongFollow"
        :font-family="lyricsFontFamily"
        :font-size="state.fontSize"
        :scale="readerComfort.comfort.value.readAlongLyricsScale"
        :line-height="state.lineHeight"
        :fg="activeMode.fg"
        :bg="activeMode.bg"
        :font-face-css="customFonts.generateFontFaceCSS() + comfortFontFaceCssFor(state.fontFamily)"
        :highlight-css="lyricsHighlight"
        :mark-words="lyricsMarksWords(readerComfort.comfort.value)"
        :letter-spacing="state.letterSpacing"
        :word-spacing="state.wordSpacing"
        :max-line-chars="readerComfort.comfort.value.maxLineChars"
        @jump="jumpToLyricsLine"
        @toggle-chrome="onMiddleTapHandler"
      />
      <div
        v-if="isNavigationLocked && !readerComfort.followsInScroll.value"
        class="absolute inset-0 z-[40] touch-none"
        @pointerdown.stop.prevent="handleBlockedPointerDown"
        @pointerup.stop.prevent="handleBlockedPointerUp"
        @touchstart.stop.prevent
        @click.stop.prevent
      />

      <!-- Tap/Click Zones Reference Overlay -->
      <Transition name="fade">
        <div v-if="showTapZones" class="absolute inset-0 z-20 pointer-events-none flex select-none">
          <!-- Floating Exit Button -->
          <button
            type="button"
            class="absolute top-4 right-4 z-50 px-3.5 py-2 rounded-xl bg-background/90 text-foreground border border-border/80 shadow-lg hover:bg-background pointer-events-auto flex items-center gap-2 text-xs font-semibold cursor-pointer transition-all duration-200 active:scale-95 animate-pulse focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55 motion-reduce:animate-none motion-reduce:transition-none"
            :title="t('reader.tapZones.close')"
            @click="closeTapZones"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.5"
              stroke-linecap="round"
              stroke-linejoin="round"
              class="lucide lucide-x text-primary"
            >
              <line x1="18" x2="6" y1="6" y2="18" />
              <line x1="6" x2="18" y1="6" y2="18" />
            </svg>
            <span>{{ t('reader.tapZones.exit') }}</span>
          </button>

          <!-- Mobile Guide -->
          <div v-if="isMobile" class="w-full h-full flex flex-col items-center justify-center bg-primary/[0.24] backdrop-blur-[4px] p-6 text-center">
            <div
              class="flex flex-col items-center gap-4 p-6 max-w-sm rounded-2xl bg-background/90 border border-border/70 shadow-2xl text-muted-foreground"
            >
              <div class="flex gap-4 items-center">
                <span class="p-3 rounded-full bg-primary/10 text-primary">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="24"
                    height="24"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    class="lucide lucide-touchpad"
                  >
                    <rect width="20" height="20" x="2" y="2" rx="2" />
                    <path d="M12 14v4" />
                    <path d="M10 16h4" />
                    <circle cx="12" cy="8" r="2" />
                  </svg>
                </span>
                <span class="p-3 rounded-full bg-primary/10 text-primary">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="24"
                    height="24"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    class="lucide lucide-hand"
                  >
                    <path d="M18 11V6a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v0" />
                    <path d="M14 10V4a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v2" />
                    <path d="M10 10.5V6a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v4.5" />
                    <path
                      d="M6 14.5V11a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v7.5A8.5 8.5 0 0 0 10.5 27h3A8.5 8.5 0 0 0 22 18.5V14a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v.5"
                    />
                  </svg>
                </span>
              </div>
              <div>
                <h3 class="text-sm font-semibold tracking-wide uppercase text-foreground mb-1">{{ t('reader.tapZones.mobileTitle') }}</h3>
                <p class="text-xs text-muted-foreground mb-4">{{ t('reader.tapZones.mobileHint') }}</p>
                <div class="space-y-3 text-left">
                  <div class="flex items-start gap-2.5">
                    <span class="w-1.5 h-1.5 rounded-full bg-primary mt-1.5" />
                    <div>
                      <p class="text-xs font-medium text-foreground">{{ t('reader.tapZones.tapAnywhere') }}</p>
                      <p class="text-[10px] text-muted-foreground">{{ t('reader.tapZones.tapAnywhereHint') }}</p>
                    </div>
                  </div>
                  <div class="flex items-start gap-2.5">
                    <span class="w-1.5 h-1.5 rounded-full bg-primary mt-1.5" />
                    <div>
                      <p class="text-xs font-medium text-foreground">{{ t('reader.tapZones.swipe') }}</p>
                      <p class="text-[10px] text-muted-foreground">{{ t('reader.tapZones.swipeHint') }}</p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- Desktop Guide -->
          <div v-else class="w-full h-full flex flex-col">
            <!-- Top Zone (64px) -->
            <div
              class="h-16 w-full flex items-center justify-center border-b-2 border-dashed border-primary/40 bg-primary/[0.18] backdrop-blur-[3px] shrink-0"
            >
              <div
                class="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-background/90 border border-border/70 shadow-md text-muted-foreground text-center animate-pulse motion-reduce:animate-none"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  class="lucide lucide-menu text-primary"
                >
                  <line x1="4" x2="20" y1="12" y2="12" />
                  <line x1="4" x2="20" y1="6" y2="6" />
                  <line x1="4" x2="20" y1="18" y2="18" />
                </svg>
                <span class="text-xs font-semibold tracking-wide uppercase text-foreground">{{ t('reader.tapZones.toggleHeader') }}</span>
                <span class="text-[10px] text-muted-foreground">{{ t('reader.tapZones.toggleHeaderHint') }}</span>
              </div>
            </div>

            <!-- Central Content Area -->
            <div class="flex-1 w-full flex min-h-0">
              <!-- Left Zone (30%) -->
              <div class="w-[30%] h-full flex flex-col items-center justify-center border-r-2 border-dashed border-primary/40 bg-primary/[0.08]">
                <div
                  class="flex flex-col items-center gap-2 p-4 mx-2 rounded-xl bg-background/90 border border-border/70 shadow-md text-muted-foreground animate-pulse motion-reduce:animate-none text-center"
                >
                  <span class="p-2 rounded-full bg-primary/10 text-primary">
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      class="lucide lucide-chevron-left"
                    >
                      <path d="m15 18-6-6 6-6" />
                    </svg>
                  </span>
                  <span class="text-xs font-semibold tracking-wide uppercase text-foreground">{{ t('reader.tapZones.previousPage') }}</span>
                  <span class="text-[10px] text-muted-foreground max-w-[120px]">{{ t('reader.tapZones.previousPageHint') }}</span>
                </div>
              </div>

              <!-- Middle Zone (40%) -->
              <div class="w-[40%] h-full flex flex-col items-center justify-center border-r-2 border-dashed border-primary/40 bg-transparent">
                <div
                  class="flex flex-col items-center gap-2 p-4 mx-2 rounded-xl bg-background/90 border border-border/70 text-muted-foreground text-center shadow-md animate-pulse motion-reduce:animate-none"
                >
                  <span class="p-2 rounded-full bg-primary/10 text-primary">
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      class="lucide lucide-menu"
                    >
                      <line x1="4" x2="20" y1="12" y2="12" />
                      <line x1="4" x2="20" y1="6" y2="6" />
                      <line x1="4" x2="20" y1="18" y2="18" />
                    </svg>
                  </span>
                  <span class="text-xs font-semibold tracking-wide uppercase text-foreground">{{ t('reader.tapZones.toggleChrome') }}</span>
                  <span class="text-[10px] text-muted-foreground max-w-[120px]">{{ t('reader.tapZones.toggleChromeHint') }}</span>
                </div>
              </div>

              <!-- Right Zone (30%) -->
              <div class="w-[30%] h-full flex flex-col items-center justify-center bg-primary/[0.08]">
                <div
                  class="flex flex-col items-center gap-2 p-4 mx-2 rounded-xl bg-background/90 border border-border/70 shadow-md text-muted-foreground animate-pulse motion-reduce:animate-none text-center"
                >
                  <span class="p-2 rounded-full bg-primary/10 text-primary">
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      class="lucide lucide-chevron-right"
                    >
                      <path d="m9 18 6-6-6-6" />
                    </svg>
                  </span>
                  <span class="text-xs font-semibold tracking-wide uppercase text-foreground">{{ t('reader.tapZones.nextPage') }}</span>
                  <span class="text-[10px] text-muted-foreground max-w-[120px]">{{ t('reader.tapZones.nextPageHint') }}</span>
                </div>
              </div>
            </div>

            <!-- Bottom Zone (64px) -->
            <div
              class="h-16 w-full flex items-center justify-center border-t-2 border-dashed border-primary/40 bg-primary/[0.18] backdrop-blur-[3px] shrink-0"
            >
              <div
                class="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-background/90 border border-border/70 shadow-md text-muted-foreground text-center animate-pulse motion-reduce:animate-none"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  class="lucide lucide-menu text-primary"
                >
                  <line x1="4" x2="20" y1="12" y2="12" />
                  <line x1="4" x2="20" y1="6" y2="6" />
                  <line x1="4" x2="20" y1="18" y2="18" />
                </svg>
                <span class="text-xs font-semibold tracking-wide uppercase text-foreground">{{ t('reader.tapZones.toggleFooter') }}</span>
                <span class="text-[10px] text-muted-foreground">{{ t('reader.tapZones.toggleFooterHint') }}</span>
              </div>
            </div>
          </div>
        </div>
      </Transition>

      <ReaderFooter
        :fraction="fraction"
        :sectionIndex="sectionIndex"
        :totalSections="totalSections"
        :sectionFractions="sectionFractions"
        :chapterStartFraction="chapterStartFraction"
        :chapterEndFraction="chapterEndFraction"
        :locationTotal="locationTotal"
        :navigationLocked="isNavigationLocked"
        class="transition-all duration-300 motion-reduce:transition-none"
        :class="footerVisible && !showTapZones ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-full pointer-events-none'"
        @prevSection="navigatePreviousSection"
        @nextSection="navigateNextSection"
        @seek="navigateToFraction"
      />
    </div>

    <ReaderSidebar
      v-if="showSidebar"
      :chapters="chapters"
      :bookmarks="bookmarks.bookmarks.value"
      :annotations="annotations.annotations.value"
      :currentCfi="cfi"
      :locationMetaByCfi="sidebarLocationMetaByCfi"
      :activeHref="activeHref"
      :expandedHrefs="expandedHrefs"
      :canPin="canPinSidebar"
      :pinned="isSidebarPinned"
      :navigationLocked="isNavigationLocked"
      @close="closeSidebar"
      @togglePinned="toggleSidebarPinned"
      @navigateChapter="navigateChapterFromSidebar"
      @navigateBookmark="navigateFromSidebar"
      @navigateAnnotation="navigateFromSidebar"
      @navigateAnnotationChapter="navigateAnnotationChapterFromSidebar"
      @deleteBookmark="handleSidebarDeleteBookmark"
      @editBookmark="handleSidebarEditBookmark"
      @deleteAnnotation="handleSidebarDeleteAnnotation"
      @toggleExpand="toggleExpand"
    />

    <ReaderSearchPanel
      v-if="showSearch"
      :results="searchResults"
      :isSearching="isSearching"
      :initialQuery="searchInitialQuery"
      :navigationLocked="isNavigationLocked"
      @search="onSearchQuery"
      @clear="onSearchClear"
      @navigate="navigateSearch($event)"
      @close="closeSearch"
    />

    <NoteDialog
      v-if="selection.showNoteDialog.value"
      :selectedText="selection.text.value"
      :modelValue="selection.noteText.value"
      :saving="isSavingAnnotation"
      @update:modelValue="selection.noteText.value = $event"
      @save="handleSaveNote"
      @cancel="selection.showNoteDialog.value = false"
    />

    <SelectionPopup
      :visible="selection.visible.value"
      :getAnchor="selection.getAnchor.value"
      :selectedText="selection.text.value"
      :overlappingAnnotationId="selection.overlappingAnnotationId.value"
      :isTtsAvailable="isTtsAvailable"
      @copy="selection.dismiss()"
      @highlight="handleHighlight"
      @search="() => openSearchWithText(selection.text.value)"
      @translate="handleTranslate"
      @define="handleDefine"
      @note="handleOpenNoteDialog"
      @deleteAnnotation="handleDeleteAnnotation"
      @dismiss="selection.dismiss()"
      @readFromHere="handleReadFromHere"
    />

    <Teleport to="body">
      <Transition name="tts-resume-fade">
        <div v-if="showTtsResumePrompt && !isTtsActive" class="fixed bottom-24 left-1/2 -translate-x-1/2 z-50 w-full max-w-sm px-4">
          <TtsResumePrompt
            :chapterIndex="ttsPosition.savedPosition.value?.chapterIndex ?? null"
            :clearing="clearingSavedTtsPosition"
            @resume="handleResumeTts"
            @playFromHere="handlePlayFromCurrentPage"
            @clearSavedPosition="handleClearSavedTtsPosition"
            @cancel="dismissResumePrompt"
          />
        </div>
      </Transition>
    </Teleport>

    <NewerPositionDialog
      :open="newerPosition !== null"
      :remotePercentage="newerPosition?.percentage ?? 0"
      :localPercentage="newerPositionLocalPercentage"
      @follow="handleFollowNewerPosition"
      @stay="handleStayAtCurrentPosition"
    />

    <DictionaryPopover
      v-if="showDictionary"
      :word="dictionaryWord"
      :position="dictionaryPosition"
      :lang="bookLanguage"
      @close="showDictionary = false"
    />

    <TranslationPopover
      v-if="showTranslation && !isMobile"
      :text="translationText"
      :position="translationPosition"
      @close="showTranslation = false"
    />

    <TranslationSheet v-if="showTranslation && isMobile" :text="translationText" @close="showTranslation = false" />

    <KeyboardShortcutsModal v-if="showHelpModal" @close="showHelpModal = false" />
  </div>
</template>

<style scoped>
.bookmark-fade-enter-active,
.bookmark-fade-leave-active {
  transition: opacity 0.2s ease;
}
.bookmark-fade-enter-from,
.bookmark-fade-leave-to {
  opacity: 0;
}
.tts-resume-fade-enter-active,
.tts-resume-fade-leave-active {
  transition:
    opacity 0.25s ease,
    transform 0.25s ease;
}
.tts-resume-fade-enter-from,
.tts-resume-fade-leave-to {
  opacity: 0;
  transform: translateX(-50%) translateY(10px);
}
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.3s ease;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .bookmark-fade-enter-active,
  .bookmark-fade-leave-active,
  .tts-resume-fade-enter-active,
  .tts-resume-fade-leave-active,
  .fade-enter-active,
  .fade-leave-active {
    transition: none;
  }
}
</style>
