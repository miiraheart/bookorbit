<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { ChevronDown, ChevronUp, Headphones, MicVocal, Pause, Play, SkipBack, SkipForward, SlidersHorizontal, X } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { useMediaOverlay } from '../composables/useMediaOverlay'
import { useMiniPlayerSpace } from '../composables/useMiniPlayerSpace'
import { useTtsMiniPlayerUi } from '@/features/tts/composables/useTtsMiniPlayerUi'
import TtsSpeedControl from '@/features/tts/components/TtsSpeedControl.vue'
import TtsSleepTimerPicker from '@/features/tts/components/TtsSleepTimerPicker.vue'
import CoverFill from '@/features/book/components/CoverFill.vue'
import ReadAlongDisplayPanel from '../../comfort/components/ReadAlongDisplayPanel.vue'
import { useReaderDisplayBridge } from '../../comfort/composables/useReaderDisplayBridge'
import { useComfortI18n } from '../../comfort/i18n'
import { formatPercent } from '@/i18n/formatters'
import { formatNarrationClock, formatNarrationSpoken, wholeNarrationSeconds } from '../lib/media-overlay-clock'
import SkipSecondsIcon from '../../shared/components/SkipSecondsIcon.vue'

const SKIP_SECONDS = 10
const POSITION_SCOPES = ['chapter', 'book'] as const

const { t } = useI18n()
const {
  isActive,
  isPlaying,
  hasEnded,
  rate,
  currentBook,
  timeLeft,
  awaitingClock,
  error,
  errorCode,
  sleepTimer,
  toggle,
  resume,
  nextSentence,
  prevSentence,
  skipBack,
  skipForward,
  setRate,
  stop,
} = useMediaOverlay()
const { isReaderFooterVisible } = useTtsMiniPlayerUi()
const { controller } = useReaderDisplayBridge()
const { ct } = useComfortI18n()

const showPanel = ref(false)
const showDisplay = ref(false)

/**
 * The closed player's reach from the window bottom, so the reader keeps its last line above it. Read
 * from layout offsets, which leave out the slide-in shift, and from the bar alone: open panels float
 * over the book instead. So does the player raised over a shown reader footer, which itself floats
 * over the book: a tap that shows the footer never resizes the page. Within a session the reach only
 * grows, so a line that comes and goes (an error, a wrapped time) does not lay the book out twice.
 */
const playerCard = ref<HTMLElement | null>(null)
const playerBar = ref<HTMLElement | null>(null)
const { setSpace } = useMiniPlayerSpace()
let playerObserver: ResizeObserver | null = null
let reach = 0

/** One rem (`bottom-4`), not the computed `bottom`, which is animated when the reader footer hides. */
function restingInset(): number {
  return Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
}

function measureSpace() {
  const card = playerCard.value
  const bar = playerBar.value
  if (!card || !bar) {
    reach = 0
    setSpace(0)
    return
  }
  reach = Math.max(reach, restingInset() + card.offsetHeight - bar.offsetTop + card.clientTop)
  setSpace(reach)
}

function remeasureSpace() {
  reach = 0
  measureSpace()
}

watch(playerBar, (bar) => {
  playerObserver?.disconnect()
  if (!bar) {
    remeasureSpace()
    return
  }
  if (typeof ResizeObserver !== 'undefined') {
    playerObserver = new ResizeObserver(measureSpace)
    playerObserver.observe(bar)
  }
  void nextTick(measureSpace)
})
window.addEventListener('resize', remeasureSpace)
onUnmounted(() => {
  window.removeEventListener('resize', remeasureSpace)
  playerObserver?.disconnect()
  setSpace(0)
})

interface PositionRow {
  scope: (typeof POSITION_SCOPES)[number]
  label: string
  elapsed: string | null
  shortLeft: string
  longLeft: string
  valueNow: number | null
  valueText: string
}

function positionRow(scope: PositionRow['scope'], total: number | null, left: number, progress: number | null): PositionRow {
  const longLeft = t(`reader.narration.${scope}Left`, { time: formatNarrationClock(left) })
  const row: PositionRow = {
    scope,
    label: t(`reader.narration.${scope}Progress`),
    elapsed: null,
    shortLeft: longLeft,
    longLeft,
    valueNow: null,
    valueText: '',
  }
  if (total === null || progress === null) return row
  const whole = wholeNarrationSeconds(total, left)
  const percent = formatPercent(Math.floor(progress * 100 + 1e-9) / 100)
  return {
    ...row,
    elapsed: t('reader.narration.position', {
      scope: t(`reader.narration.${scope}Label`),
      elapsed: formatNarrationClock(whole.elapsed),
      total: formatNarrationClock(whole.total),
      percent,
    }),
    shortLeft: t('reader.narration.left', { time: formatNarrationClock(whole.left) }),
    valueNow: Math.round(progress * 1000) / 10,
    valueText: t('reader.narration.progressText', {
      percent,
      elapsed: formatNarrationSpoken(whole.elapsed),
      total: formatNarrationSpoken(whole.total),
      left: formatNarrationSpoken(whole.left),
    }),
  }
}

const positionRows = computed(() => {
  const time = timeLeft.value
  if (!time) return []
  const rows = [positionRow('chapter', time.chapterTotal, time.chapter, time.chapterProgress)]
  if (time.book !== null) rows.push(positionRow('book', time.bookTotal, time.book, time.bookProgress))
  return rows
})

const playerTitle = computed(() => currentBook.value?.title ?? t('reader.narration.fallbackTitle'))

const lyricsOn = computed(() => controller.value?.comfort.value.readAlongLyrics ?? false)

/** Picking a timer here also makes it the one each read-along starts with. */
const savingSleepTimer = computed(() => ({
  ...sleepTimer,
  startTimer: (minutes: number) => {
    sleepTimer.startTimer(minutes)
    controller.value?.updateComfort({ readAlongSleepMinutes: minutes })
  },
  cancelTimer: () => {
    sleepTimer.cancelTimer()
    controller.value?.updateComfort({ readAlongSleepMinutes: 0 })
  },
}))

function toggleLyrics() {
  controller.value?.updateComfort({ readAlongLyrics: !lyricsOn.value })
}

function toggleDisplay() {
  showDisplay.value = !showDisplay.value
  if (showDisplay.value) showPanel.value = false
}

const containerPositionClass = computed(() =>
  isReaderFooterVisible.value ? 'bottom-[calc(1rem+2.5rem)] sm:bottom-[calc(1rem+2.75rem)]' : 'bottom-4',
)

function handleSetRate(value: number) {
  setRate(value)
}

function togglePanel() {
  showPanel.value = !showPanel.value
  if (showPanel.value) showDisplay.value = false
}

function handleContinue() {
  resume()
}

function handleStop() {
  showPanel.value = false
  showDisplay.value = false
  stop()
}
</script>

<template>
  <Transition name="slide-up">
    <div
      v-if="isActive"
      data-mini-player
      class="fixed z-50 left-1/2 -translate-x-1/2 w-[calc(100vw-16px)] max-w-[480px] sm:max-w-[600px] lg:max-w-[720px] transition-[bottom] duration-300 motion-reduce:transition-none"
      :class="containerPositionClass"
    >
      <div ref="playerCard" class="bg-card border border-border rounded-xl shadow-2xl overflow-hidden">
        <div v-if="showPanel" class="px-3 pt-3 pb-1 space-y-3">
          <TtsSpeedControl :speed="rate" @update:speed="handleSetRate" />
          <TtsSleepTimerPicker :sleepTimer="savingSleepTimer" />
        </div>
        <ReadAlongDisplayPanel v-if="showDisplay && controller" :controller="controller" />

        <div ref="playerBar" data-mini-player-bar>
          <div v-if="positionRows.length" class="space-y-2 px-3 pt-3">
            <div v-for="row in positionRows" :key="row.scope" :data-testid="`narration-${row.scope}-position`">
              <div
                v-if="row.valueNow !== null"
                class="h-1 overflow-hidden rounded-full bg-muted"
                role="progressbar"
                :aria-label="row.label"
                aria-valuemin="0"
                aria-valuemax="100"
                :aria-valuenow="row.valueNow"
                :aria-valuetext="row.valueText"
                :data-testid="`narration-${row.scope}-progress`"
              >
                <div
                  class="h-full bg-primary transition-[width] duration-300 ease-linear motion-reduce:transition-none"
                  :style="{ width: `${row.valueNow}%` }"
                />
              </div>
              <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                <span v-if="row.elapsed" class="whitespace-nowrap" data-testid="narration-elapsed">{{ row.elapsed }}</span>
                <span class="ml-auto whitespace-nowrap sm:hidden" data-testid="narration-left-short">{{ row.shortLeft }}</span>
                <span class="ml-auto whitespace-nowrap max-sm:hidden" data-testid="narration-left-long">{{ row.longLeft }}</span>
              </div>
            </div>
          </div>

          <div v-else-if="awaitingClock" class="space-y-2 px-3 pt-3" aria-hidden="true">
            <div v-for="scope in POSITION_SCOPES" :key="scope" data-testid="narration-position-pending">
              <div class="h-1 rounded-full bg-muted" />
              <div class="mt-1 text-xs">&nbsp;</div>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2 px-3 py-2.5">
            <button
              type="button"
              class="flex-shrink-0 w-8 h-10 rounded-xs bg-muted overflow-hidden flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55"
              :aria-label="t('reader.narration.openControls')"
              :aria-expanded="showPanel"
              @click="togglePanel"
            >
              <CoverFill v-if="currentBook?.coverUrl" :src="currentBook.coverUrl" />
              <Headphones v-else class="w-4 h-4 text-muted-foreground" aria-hidden="true" />
            </button>

            <button
              type="button"
              class="flex-1 min-w-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55"
              :aria-label="t('reader.narration.openControls')"
              :aria-expanded="showPanel"
              @click="togglePanel"
            >
              <div class="text-sm font-medium truncate text-foreground" :title="playerTitle" data-testid="narration-title">{{ playerTitle }}</div>
              <div class="text-xs text-muted-foreground truncate">{{ t('reader.narration.meta', { speed: rate }) }}</div>
            </button>

            <div
              role="group"
              :aria-label="ct('readAlong.transport')"
              class="flex items-center gap-2 max-sm:order-last max-sm:basis-full max-sm:justify-center max-sm:gap-4"
            >
              <button
                type="button"
                class="p-1.5 rounded-md hover:bg-accent text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55"
                :aria-label="t('reader.skip.back', { count: SKIP_SECONDS })"
                data-testid="narration-skip-back"
                @click="skipBack"
              >
                <SkipSecondsIcon direction="back" :seconds="SKIP_SECONDS" class="w-5 h-5" />
              </button>
              <button
                type="button"
                class="p-1.5 rounded-md hover:bg-accent text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55"
                :aria-label="t('reader.narration.previousSentence')"
                @click="prevSentence"
              >
                <SkipBack class="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                class="p-2 rounded-full bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55"
                :aria-label="isPlaying ? t('reader.narration.pause') : t('reader.narration.play')"
                :disabled="hasEnded"
                @click="toggle"
              >
                <Pause v-if="isPlaying" class="w-4 h-4" aria-hidden="true" />
                <Play v-else class="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                class="p-1.5 rounded-md hover:bg-accent text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55"
                :aria-label="t('reader.narration.nextSentence')"
                @click="nextSentence"
              >
                <SkipForward class="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                class="p-1.5 rounded-md hover:bg-accent text-muted-foreground disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55"
                :aria-label="t('reader.skip.forward', { count: SKIP_SECONDS })"
                :disabled="hasEnded"
                data-testid="narration-skip-forward"
                @click="skipForward"
              >
                <SkipSecondsIcon direction="forward" :seconds="SKIP_SECONDS" class="w-5 h-5" />
              </button>
            </div>

            <button
              type="button"
              v-if="controller && !controller.isFixedLayout.value"
              class="p-1.5 rounded-md hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55"
              :class="lyricsOn ? 'text-primary' : 'text-muted-foreground'"
              :aria-label="ct('readAlong.lyrics')"
              :aria-pressed="lyricsOn"
              data-testid="mini-player-lyrics"
              data-opens-lyrics
              @click="toggleLyrics"
            >
              <MicVocal class="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              v-if="controller"
              class="p-1.5 rounded-md hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55"
              :class="showDisplay ? 'text-primary' : 'text-muted-foreground'"
              :aria-label="showDisplay ? ct('readAlong.closeDisplay') : ct('readAlong.display')"
              :aria-expanded="showDisplay"
              data-testid="mini-player-display"
              @click="toggleDisplay"
            >
              <SlidersHorizontal class="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              class="p-1.5 rounded-md hover:bg-accent text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55"
              :class="controller ? 'max-sm:hidden' : undefined"
              :aria-label="showPanel ? t('reader.narration.hideControls') : t('reader.narration.showControls')"
              @click="togglePanel"
            >
              <ChevronDown v-if="showPanel" class="w-4 h-4" aria-hidden="true" />
              <ChevronUp v-else class="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              class="p-1.5 rounded-md hover:bg-accent text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55"
              :aria-label="t('reader.narration.stop')"
              @click="handleStop"
            >
              <X class="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <div v-if="error" role="alert" class="flex items-center gap-3 px-3 pb-2 text-xs text-destructive">
            <span class="min-w-0 flex-1">{{ error }}</span>
            <button
              type="button"
              v-if="errorCode === 'blocked'"
              class="flex-shrink-0 rounded-md bg-primary px-2.5 py-1 font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55"
              data-testid="narration-continue"
              @click="handleContinue"
            >
              {{ t('reader.narration.continue') }}
            </button>
          </div>
          <div v-else-if="hasEnded" role="status" class="px-3 pb-2 text-xs text-muted-foreground">{{ t('reader.narration.ended') }}</div>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.slide-up-enter-active,
.slide-up-leave-active {
  transition:
    opacity 0.3s ease,
    translate 0.3s ease;
}
.slide-up-enter-from,
.slide-up-leave-to {
  translate: 0 100%;
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .slide-up-enter-active,
  .slide-up-leave-active {
    transition: none;
  }
}
</style>
