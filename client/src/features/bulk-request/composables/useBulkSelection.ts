import { computed, ref, shallowRef, toValue, watch, type MaybeRefOrGetter } from 'vue'
import type { BulkRequestItemPayload } from '@bookorbit/types'

/**
 * The books picked on one page for a bulk request, each kept as the payload its own Request button
 * would send. Leaving select mode forgets the picks. `offered` is whether the page shows its select
 * controls: a page kept in memory leaves select mode when they go, as nothing would be left to leave it with.
 */
export function useBulkSelection(offered: MaybeRefOrGetter<boolean> = true) {
  const selecting = ref(false)
  const picked = shallowRef(new Map<string, BulkRequestItemPayload>())
  const count = computed(() => picked.value.size)
  const items = computed(() => [...picked.value.values()])

  function isSelected(key: string): boolean {
    return picked.value.has(key)
  }

  function toggle(payload: BulkRequestItemPayload): void {
    const next = new Map(picked.value)
    if (next.has(payload.key)) next.delete(payload.key)
    else next.set(payload.key, payload)
    picked.value = next
  }

  function selectAll(payloads: BulkRequestItemPayload[]): void {
    const next = new Map(picked.value)
    for (const payload of payloads) next.set(payload.key, payload)
    picked.value = next
  }

  function clear(): void {
    picked.value = new Map()
  }

  function start(): void {
    selecting.value = true
  }

  function stop(): void {
    selecting.value = false
    clear()
  }

  watch(
    () => toValue(offered),
    (shown) => {
      if (!shown) stop()
    },
  )

  return { selecting, count, items, isSelected, toggle, selectAll, clear, start, stop }
}

export type BulkSelection = ReturnType<typeof useBulkSelection>
