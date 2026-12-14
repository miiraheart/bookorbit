<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/vue-virtual'
import { useElementSize } from '@vueuse/core'
import type { ReadAlongFollowPosition } from '@bookorbit/types'
import EmptyState from '@/components/EmptyState.vue'
import { Skeleton } from '@/components/ui/skeleton'
import { FOLLOW_RATIOS, followOffset } from '../lib/follow'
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
}>()
const emit = defineEmits<{ jump: [fragment: string]; toggleChrome: [] }>()
const followPaused = defineModel<boolean>('followPaused', { default: false })

const { ct } = useComfortI18n()

const TALL_LINE_SHARE = 0.8
const WORD_MARGIN_SHARE = 0.1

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

function scrollTo(el: HTMLElement, top: number, smooth: boolean) {
  const behavior = smooth && !prefersReducedMotion() ? 'smooth' : 'auto'
  if (typeof el.scrollTo === 'function') el.scrollTo({ top, behavior })
  else el.scrollTop = top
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

function scrollToCurrent(smooth: boolean) {
  const target = followTarget.value
  const el = scroller.value
  if (!el || target === null) return
  scrollTo(el, target, smooth)
}

/** While following, the follow alone owns the scroll position: the virtualizer's anchoring would shift it a second time. */
watch(
  followPaused,
  (paused) => {
    virtualizer.value.shouldAdjustScrollPositionOnItemSizeChange = paused ? undefined : () => false
  },
  { immediate: true },
)

/** A sentence taller than the view is followed word by word, so the spoken word never runs off screen. */
async function keepSpokenWordInView() {
  const el = scroller.value
  const item = currentItem()
  if (followPaused.value || !el || !item || item.size <= el.clientHeight * TALL_LINE_SHARE) return
  await nextTick()
  const word = el.querySelector(`.${LYRICS_WORD_CLASS}`)
  if (!word) return
  const view = el.getBoundingClientRect()
  const rect = word.getBoundingClientRect()
  if (rect.top >= view.top + view.height * WORD_MARGIN_SHARE && rect.bottom <= view.bottom - view.height * WORD_MARGIN_SHARE * 2) return
  scrollTo(el, Math.max(0, el.scrollTop + rect.top - view.top - view.height * FOLLOW_RATIOS[props.position]), true)
}

watch(spokenId, () => void keepSpokenWordInView())

watch(
  () => [props.chapter, currentIndex.value, followPaused.value, viewport.value, props.position, followTarget.value] as const,
  async ([chapter, index, paused, height, position, target], previous) => {
    if (paused) return
    const sameChapter = chapter === previous?.[0]
    const moved = index !== previous?.[1] || height !== previous?.[3] || position !== previous?.[4]
    const before = previous?.[5]
    const measuredOnly = sameChapter && previous?.[2] === paused && !moved && target !== null && before !== null && before !== undefined
    await nextTick()
    const el = scroller.value
    const item = currentItem()
    const tall = !!el && !!item && item.size > el.clientHeight * TALL_LINE_SHARE
    // A tall sentence is followed word by word: when only a row measurement moved it, shift by the same amount so the spoken word stays where she sees it.
    if (measuredOnly && tall && el) scrollTo(el, Math.max(0, el.scrollTop + target - before), false)
    else scrollToCurrent(sameChapter && previous?.[2] === paused && moved)
  },
  { immediate: true },
)

function rowClass(index: number): string {
  return lines.value[index]!.paragraphStart && index > 0 ? 'pt-[1.1em]' : 'pt-[0.45em]'
}

function handleUserScroll() {
  if (!followPaused.value) followPaused.value = true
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
  if (event.key !== 'Enter' && event.key !== ' ') return
  const line = event.target instanceof HTMLElement ? event.target : null
  const fragment = line?.dataset.lineFragment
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
    class="absolute inset-0 z-[45] overflow-y-auto overscroll-contain px-5 sm:px-10"
    :style="{ background: bg, color: fg }"
    data-testid="read-along-lyrics"
    @click="handleClick"
    @keydown="handleKeydown"
    @wheel.passive="handleUserScroll"
    @touchmove.passive="handleUserScroll"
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
