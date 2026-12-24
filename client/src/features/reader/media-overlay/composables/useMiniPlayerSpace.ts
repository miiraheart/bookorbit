import { computed, onMounted, onUnmounted, readonly, ref, watch, type Ref } from 'vue'

/** How far the closed read-along mini player reaches up from the bottom of the window, in px; 0 when hidden. */
const space = ref(0)

export function useMiniPlayerSpace() {
  function setSpace(px: number) {
    space.value = Math.max(0, Math.round(px))
  }
  return { space: readonly(space), setSpace }
}

/** The part of an area, ending at `areaBottom`, that the closed player covers. */
export function bookAreaOverlap({ areaBottom, viewportHeight, space }: { areaBottom: number; viewportHeight: number; space: number }): number {
  if (space <= 0) return 0
  return Math.max(0, Math.round(areaBottom - (viewportHeight - space)))
}

/**
 * Bottom clearance for the book area, so its last line sits above the closed player. Opened player
 * panels float over the book instead: they are short-lived, and reflowing the book for each would
 * move the page under the reader.
 */
export function useMiniPlayerClearance(area: Ref<HTMLElement | null>) {
  const areaBottom = ref<number | null>(null)
  const viewportHeight = ref(typeof window === 'undefined' ? 0 : window.innerHeight)

  function measure() {
    viewportHeight.value = window.innerHeight
    areaBottom.value = area.value ? area.value.getBoundingClientRect().bottom : null
  }

  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
  onMounted(() => window.addEventListener('resize', measure))
  onUnmounted(() => {
    window.removeEventListener('resize', measure)
    observer?.disconnect()
  })
  watch(
    area,
    (el, previous) => {
      if (previous) observer?.unobserve(previous)
      if (el) observer?.observe(el)
      measure()
    },
    { flush: 'post', immediate: true },
  )
  watch(space, measure)

  return computed(() =>
    areaBottom.value === null ? 0 : bookAreaOverlap({ areaBottom: areaBottom.value, viewportHeight: viewportHeight.value, space: space.value }),
  )
}
