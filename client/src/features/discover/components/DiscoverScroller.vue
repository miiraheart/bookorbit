<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronLeft, ChevronRight } from '@lucide/vue'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'

/**
 * A horizontal shelf: snap scrolling and a peeking item on a phone; from `sm` up an edge fade and
 * arrow buttons that appear only when there is more to scroll that way.
 */
const { t } = useI18n()
const list = ref<HTMLElement | null>(null)
const canBack = ref(false)
const canForward = ref(false)

function update() {
  const el = list.value
  if (!el) return
  canBack.value = el.scrollLeft > 4
  canForward.value = el.scrollLeft + el.clientWidth < el.scrollWidth - 4
}

function scrollBy(direction: 1 | -1) {
  const el = list.value
  if (el) el.scrollBy({ left: direction * Math.max(200, el.clientWidth * 0.8), behavior: 'smooth' })
}

function handleBack() {
  scrollBy(-1)
}

function handleForward() {
  scrollBy(1)
}

let observer: ResizeObserver | null = null
onMounted(() => {
  update()
  if (typeof ResizeObserver !== 'undefined' && list.value) {
    observer = new ResizeObserver(update)
    observer.observe(list.value)
  }
})
onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <div class="group/scroller relative">
    <ul
      ref="list"
      class="flex snap-x snap-mandatory items-start gap-4 overflow-x-auto pb-2 [scrollbar-width:none] max-sm:-ms-(--shell-content-gutter) max-sm:-me-(--shell-gap) max-sm:ps-(--shell-content-gutter) max-sm:pe-(--shell-gap) max-sm:scroll-ps-(--shell-content-gutter) sm:snap-none sm:pe-8 sm:[mask-image:linear-gradient(to_right,#000_calc(100%_-_2rem),transparent)] [&::-webkit-scrollbar]:hidden"
      data-testid="discover-scroller"
      @scroll.passive="update"
    >
      <slot />
    </ul>
    <button
      v-if="canBack"
      type="button"
      class="absolute top-1/3 -left-3 z-10 hidden size-9 items-center justify-center rounded-full border border-border bg-background/95 shadow-md transition-opacity hover:bg-muted sm:flex"
      :aria-label="t(`${DISCOVER_MESSAGE_ROOT}.scrollBack`)"
      data-testid="discover-scroll-back"
      @click="handleBack"
    >
      <ChevronLeft class="size-5" aria-hidden="true" />
    </button>
    <button
      v-if="canForward"
      type="button"
      class="absolute top-1/3 -right-3 z-10 hidden size-9 items-center justify-center rounded-full border border-border bg-background/95 shadow-md transition-opacity hover:bg-muted sm:flex"
      :aria-label="t(`${DISCOVER_MESSAGE_ROOT}.scrollForward`)"
      data-testid="discover-scroll-forward"
      @click="handleForward"
    >
      <ChevronRight class="size-5" aria-hidden="true" />
    </button>
  </div>
</template>
