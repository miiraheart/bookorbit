<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/vue-virtual'
import { useElementSize } from '@vueuse/core'
import type { ReadAlongFollowPosition } from '@bookorbit/types'
import EmptyState from '@/components/EmptyState.vue'
import { Skeleton } from '@/components/ui/skeleton'
import { FOLLOW_RATIOS, followOffset, isTallSentence } from '../lib/follow'
import { decideFollow, followCause, type FollowAction, type WordBox } from '../lib/lyrics-follow'
import { currentLineIndex, fragmentId, LYRICS_WORD_CLASS, mutedLyricsColor, type LyricsChapter } from '../lib/lyrics'
import { useComfortI18n } from '../i18n'
import ReadAlongLyricsLine from './ReadAlongLyricsLine.vue'

const props = defineProps<{
  chapter: LyricsChapter | null
  currentFragment: string | null
  currentSentenceFragment: string | null
  position: ReadAlongFollowPosition
  fontFamily: string | null
  fontSize: number
  scale: number
  lineHeight: number
  fg: string
  bg: string
  /** @font-face rules for uploaded fonts, which the app document does not otherwise declare. */
  fontFaceCss: string
  /** The rule that marks the spoken word, as the page marks it. */
  highlightCss: string
  /** False when she lights whole sentences: the line is the sentence and no word is marked. */
  markWords: boolean
  /** The page's own spacing and line limit, in em and characters; null keeps the font's own. */
  letterSpacing: number | null
  wordSpacing: number | null
  maxLineChars: number | null
}>()
const emit = defineEmits<{ jump: [fragment: string]; toggleChrome: [] }>()
const followPaused = defineModel<boolean>('followPaused', { default: false })

const { ct } = useComfortI18n()

const scroller = ref<HTMLElement | null>(null)
const { height: viewport } = useElementSize(scroller)

const style = document.createElement('style')
style.setAttribute('data-read-along-lyrics', '')
document.head.appendChild(style)
watch(
  () => `${props.fontFaceCss}\n${props.highlightCss}`,
  (css) => (style.textContent = css),
  { immediate: true },
)
onUnmounted(() => style.remove())
// The view takes the keyboard as it opens, so the scroll keys move it rather than the book page under it,
// unless she already put focus on something else while narration was starting.
onMounted(() => {
  const focused = document.activeElement
  if (!focused || focused === document.body) scroller.value?.focus({ preventScroll: true })
})

const currentIndex = ref<number | null>(null)
watch(
  () => [props.chapter, props.currentFragment, props.currentSentenceFragment] as const,
  ([chapter, fragment, sentence], previous) => {
    const index = currentLineIndex(chapter, fragment, sentence)
    if (index !== null) currentIndex.value = index
    else if (chapter !== previous?.[0]) currentIndex.value = null
  },
  { immediate: true },
)
const spokenId = computed(() => (props.markWords ? fragmentId(props.currentFragment) : null))

const fontPx = computed(() => Math.round(props.fontSize * props.scale))
const textStyle = computed(() => ({
  fontFamily: props.fontFamily ?? 'serif',
  fontSize: `clamp(16px, ${fontPx.value}px, 8vw)`,
  lineHeight: String(props.lineHeight),
  ...(props.letterSpacing === null ? {} : { letterSpacing: `${props.letterSpacing}em` }),
  ...(props.wordSpacing === null ? {} : { wordSpacing: `${props.wordSpacing}em` }),
  ...(props.maxLineChars === null ? {} : { maxWidth: `min(${props.maxLineChars}ch, 100%)` }),
}))
const muted = computed(() => mutedLyricsColor(props.fg, props.bg))

const lines = computed(() => props.chapter?.lines ?? [])
const virtualizer = useVirtualizer(
  computed(() => {
    const pinned = currentIndex.value
    const ratio = FOLLOW_RATIOS[props.position]
    return {
      count: lines.value.length,
      getScrollElement: () => scroller.value,
      estimateSize: () => Math.round(fontPx.value * props.lineHeight * 2.4),
      overscan: 6,
      paddingStart: Math.round(viewport.value * ratio),
      paddingEnd: Math.round(viewport.value * (1 - ratio)),
      getItemKey: (index: number) => `${props.chapter?.sectionIndex}:${index}`,
      rangeExtractor: (range: Range) => {
        const indexes = defaultRangeExtractor(range)
        if (pinned === null || pinned >= range.count || indexes.includes(pinned)) return indexes
        return [...indexes, pinned].sort((a, b) => a - b)
      },
    }
  }),
)
const rows = computed(() => virtualizer.value.getVirtualItems())
const totalSize = computed(() => virtualizer.value.getTotalSize())

function measure(el: unknown) {
  if (el instanceof Element) virtualizer.value.measureElement(el)
}

function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

let pendingTop: number | null = null

function scrollTo(el: HTMLElement, top: number, smooth: boolean) {
  const behavior = smooth && !prefersReducedMotion() ? 'smooth' : 'auto'
  const native = typeof el.scrollTo === 'function'
  pendingTop = native && behavior === 'smooth' ? top : null
  if (native) el.scrollTo({ top, behavior })
  else el.scrollTop = top
}

function handleScroll() {
  if (pendingTop !== null && scroller.value && Math.abs(scroller.value.scrollTop - pendingTop) <= 1) pendingTop = null
}

function handleScrollEnd() {
  pendingTop = null
}

function currentItem() {
  const index = currentIndex.value
  return index === null ? undefined : virtualizer.value.measurementsCache[index]
}

/**
 * Where the view must scroll to follow the line being read. It moves when rows are measured: on a
 * narrow screen real lines are much taller than the estimate, so the first scroll is only a guess.
 */
const followTarget = computed(() => {
  const el = scroller.value
  const content = totalSize.value
  const item = currentItem()
  if (!el || !item) return null
  return followOffset({ top: item.start, height: item.size, viewport: viewport.value || el.clientHeight, content }, props.position)
})

/** While following, the follow alone owns the scroll position: the virtualizer's anchoring would shift it a second time. */
watch(
  followPaused,
  (paused) => {
    if (paused) pendingTop = null
    virtualizer.value.shouldAdjustScrollPositionOnItemSizeChange = paused ? undefined : () => false
  },
  { immediate: true },
)

function spokenWordBox(el: HTMLElement): WordBox | null {
  const word = el.querySelector(`.${LYRICS_WORD_CLASS}`)
  if (!word) return null
  const rect = word.getBoundingClientRect()
  const top = el.scrollTop + rect.top - el.getBoundingClientRect().top
  return { top, bottom: top + rect.height }
}

function applyFollow(el: HTMLElement, action: FollowAction) {
  if (action.kind === 'scroll') scrollTo(el, action.top, action.smooth)
  if (action.kind !== 'shift') return
  scrollTo(el, el.scrollTop + action.delta, false)
  if (action.pending !== null) scrollTo(el, action.pending, true)
}

/** Line and spoken word share this one follow, so a later event re-aims a smooth scroll instead of cancelling it. */
watch(
  () => [props.chapter, currentIndex.value, followPaused.value, viewport.value, props.position, followTarget.value, spokenId.value] as const,
  async ([chapter, index, paused, height, position, target, spoken], previous) => {
    if (paused) return
    const cause = followCause({
      chapter: !previous || chapter !== previous[0],
      paused: paused !== previous?.[2],
      line: index !== previous?.[1],
      layout: height !== previous?.[3] || position !== previous?.[4],
      word: spoken !== previous?.[6],
    })
    await nextTick()
    const el = scroller.value
    if (!el) return
    const view = el.clientHeight
    const item = currentItem()
    const action = decideFollow({
      paused: followPaused.value,
      cause,
      tall: !!item && isTallSentence(item.size, view),
      viewport: view,
      ratio: FOLLOW_RATIOS[props.position],
      maxScroll: Math.max(0, totalSize.value - (viewport.value || view)),
      scrollTop: el.scrollTop,
      pending: pendingTop,
      previousTarget: previous?.[5] ?? null,
      target,
      word: spokenWordBox(el),
    })
    applyFollow(el, action)
  },
  { immediate: true },
)

function rowClass(index: number): string {
  return lines.value[index]!.paragraphStart && index > 0 ? 'pt-[1.1em]' : 'pt-[0.45em]'
}

function handleUserScroll() {
  if (!followPaused.value) followPaused.value = true
}

const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'])

/** A press on the scrollbar, which sits past the content width of the scrolling area. */
function handlePointerDown(event: PointerEvent) {
  const el = scroller.value
  if (el && event.clientX - el.getBoundingClientRect().left >= el.clientWidth) handleUserScroll()
}

function handleClick(event: MouseEvent) {
  const target = event.target instanceof Element ? event.target : null
  const line = target?.closest<HTMLElement>('[data-line-fragment]')
  if (!line) {
    emit('toggleChrome')
    return
  }
  const word = target?.closest<HTMLElement>('[data-fragment]')
  const fragment = word?.dataset.fragment ?? line.dataset.lineFragment
  if (!fragment) return
  followPaused.value = false
  emit('jump', fragment)
}

function handleKeydown(event: KeyboardEvent) {
  const line = event.target instanceof HTMLElement ? event.target : null
  const fragment = line?.dataset.lineFragment
  if (SCROLL_KEYS.has(event.key)) {
    // The view scrolls itself. Space is not one of them: it plays and pauses, as everywhere in the reader.
    event.stopPropagation()
    handleUserScroll()
    return
  }
  if (event.key !== 'Enter' && event.key !== ' ') return
  if (!fragment) return
  event.preventDefault()
  event.stopPropagation()
  followPaused.value = false
  emit('jump', fragment)
}
</script>

<template>
  <div
    ref="scroller"
    tabindex="-1"
    role="region"
    :aria-label="ct('readAlong.lyricsView')"
    data-reader-own-keys
    class="absolute inset-0 z-[45] overflow-y-auto overscroll-contain px-5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/55 sm:px-10"
    :style="{ background: bg, color: fg }"
    data-testid="read-along-lyrics"
    @click="handleClick"
    @keydown="handleKeydown"
    @scroll.passive="handleScroll"
    @scrollend="handleScrollEnd"
    @wheel.passive="handleUserScroll"
    @touchmove.passive="handleUserScroll"
    @pointerdown="handlePointerDown"
  >
    <div
      v-if="!chapter"
      class="mx-auto flex h-full w-full max-w-[min(48rem,100%)] flex-col justify-center gap-4"
      :aria-label="ct('readAlong.lyricsLoading')"
    >
      <Skeleton class="h-7 w-11/12" />
      <Skeleton class="h-7 w-3/4" />
      <Skeleton class="h-7 w-5/6" />
    </div>
    <div v-else-if="lines.length === 0" class="mx-auto flex h-full w-full max-w-[min(48rem,100%)] items-center">
      <EmptyState class="w-full" :title="ct('readAlong.lyricsEmpty')" :hint="ct('readAlong.lyricsEmptyHint')" />
    </div>
    <div v-else class="relative mx-auto w-full max-w-[min(48rem,100%)]" :style="{ ...textStyle, height: `${totalSize}px` }">
      <div
        v-for="row in rows"
        :key="String(row.key)"
        :ref="measure"
        :data-index="row.index"
        class="absolute inset-x-0 top-0"
        :class="rowClass(row.index)"
        :style="{ transform: `translateY(${row.start}px)` }"
      >
        <ReadAlongLyricsLine
          :line="lines[row.index]!"
          :current="row.index === currentIndex"
          :spoken-id="row.index === currentIndex ? spokenId : null"
          :color="row.index === currentIndex ? fg : muted"
        />
      </div>
    </div>
  </div>
</template>
