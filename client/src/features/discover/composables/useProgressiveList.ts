import { computed, onUnmounted, ref, watch, type Ref } from 'vue'

const FIRST = 3
const STEP = 2

/**
 * A long list painted a few at a time: the first ones at once, the rest a couple per frame, so the top of the
 * page shows before every shelf below it is built. A new list starts over.
 */
export function useProgressiveList<T>(items: Ref<readonly T[]>) {
  const count = ref(FIRST)
  let frame: number | null = null

  function stop(): void {
    if (frame !== null) cancelAnimationFrame(frame)
    frame = null
  }

  function grow(): void {
    frame = null
    if (count.value >= items.value.length) return
    count.value += STEP
    frame = requestAnimationFrame(grow)
  }

  watch(
    items,
    (next, previous) => {
      stop()
      if (!previous || previous.length === 0) count.value = FIRST
      if (count.value < next.length) frame = requestAnimationFrame(grow)
    },
    { immediate: true },
  )
  onUnmounted(stop)

  return { shown: computed(() => items.value.slice(0, count.value)) }
}
