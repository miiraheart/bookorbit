<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronLeft, ChevronRight } from '@lucide/vue'
import type { BookRequestMediaKind, DiscoverHeroPick, DiscoverItem } from '@bookorbit/types'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'
import DiscoverFeatured from './DiscoverFeatured.vue'

/**
 * The featured picks: one slide at a time, moving on by itself every few seconds unless the pointer or
 * focus rests on it (or the reader prefers less motion), with arrows, dots, and a swipe on a phone.
 */
const props = defineProps<{ picks: DiscoverHeroPick[]; canRequest: boolean; requestingKey: string | null }>()
const emit = defineEmits<{ open: [item: DiscoverItem]; request: [item: DiscoverItem, kind: BookRequestMediaKind] }>()

const ADVANCE_MS = 7000
const SWIPE_PX = 40

const { t } = useI18n()
function dt(key: string, params: Record<string, unknown> = {}): string {
  return t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)
}

const index = ref(0)
const paused = ref(false)
const current = computed(() => props.picks[Math.min(index.value, props.picks.length - 1)] ?? null)

function go(next: number) {
  const count = props.picks.length
  if (count > 0) index.value = (next + count) % count
}

function handlePrevious() {
  go(index.value - 1)
}

function handleNext() {
  go(index.value + 1)
}

function handleDot(next: number) {
  go(next)
}

function handlePause() {
  paused.value = true
}

function handleResume() {
  paused.value = false
}

let startX: number | null = null
function handlePointerDown(event: PointerEvent) {
  startX = event.clientX
}

function handlePointerUp(event: PointerEvent) {
  if (startX === null) return
  const dx = event.clientX - startX
  startX = null
  if (Math.abs(dx) >= SWIPE_PX) go(index.value + (dx < 0 ? 1 : -1))
}

function handleOpen() {
  if (current.value) emit('open', current.value.item)
}

function handleRequest(kind: BookRequestMediaKind) {
  if (current.value) emit('request', current.value.item, kind)
}

let timer: ReturnType<typeof setInterval> | null = null
onMounted(() => {
  const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (reduced) return
  timer = setInterval(() => {
    if (!paused.value && props.picks.length > 1) go(index.value + 1)
  }, ADVANCE_MS)
})
onBeforeUnmount(() => {
  if (timer) clearInterval(timer)
})
watch(
  () => props.picks.map((pick) => pick.item.key).join(),
  () => (index.value = 0),
)
</script>

<template>
  <section
    v-if="current"
    class="relative overflow-hidden rounded-2xl border border-border bg-card"
    :aria-label="dt('hero.label')"
    aria-roledescription="carousel"
    data-testid="discover-hero"
    @mouseenter="handlePause"
    @mouseleave="handleResume"
    @focusin="handlePause"
    @focusout="handleResume"
    @pointerdown="handlePointerDown"
    @pointerup="handlePointerUp"
  >
    <DiscoverFeatured
      :key="current.item.key"
      :pick="current"
      :can-request="canRequest"
      :busy="requestingKey !== null"
      :data-testid="`discover-hero-slide-${index}`"
      aria-live="polite"
      @open="handleOpen"
      @request="handleRequest"
    />

    <div v-if="picks.length > 1" class="flex items-center justify-between gap-2 px-4 pb-3 sm:px-6">
      <div class="flex gap-1.5" role="group">
        <button
          v-for="(pick, dot) in picks"
          :key="pick.item.key"
          type="button"
          class="h-2 rounded-full transition-all"
          :class="dot === index ? 'w-6 bg-primary' : 'w-2 bg-muted-foreground/40 hover:bg-muted-foreground/70'"
          :aria-label="dt('hero.goTo', { number: dot + 1 })"
          :aria-current="dot === index"
          :data-testid="`discover-hero-dot-${dot}`"
          @click="handleDot(dot)"
        />
      </div>
      <div class="hidden gap-1 sm:flex">
        <button type="button" class="flex size-8 items-center justify-center rounded-full border border-border bg-background/80 hover:bg-muted" :aria-label="dt('hero.previous')" @click="handlePrevious">
          <ChevronLeft class="size-4" aria-hidden="true" />
        </button>
        <button type="button" class="flex size-8 items-center justify-center rounded-full border border-border bg-background/80 hover:bg-muted" :aria-label="dt('hero.next')" data-testid="discover-hero-next" @click="handleNext">
          <ChevronRight class="size-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  </section>
</template>
