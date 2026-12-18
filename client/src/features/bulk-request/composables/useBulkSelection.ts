import { computed, ref, shallowRef } from 'vue'
import { MAX_BULK_REQUEST_ITEMS, type BulkRequestItemPayload } from '@bookorbit/types'

/**
 * The books picked on one page for a bulk request, each kept as the payload its own Request button
 * would send. Leaving select mode forgets the picks.
 */
export function useBulkSelection() {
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

  /** Adds the books not picked yet, as many as one request may hold; false when some were left out. */
  function selectAll(payloads: BulkRequestItemPayload[]): boolean {
    const next = new Map(picked.value)
    let fitted = true
    for (const payload of payloads) {
      if (!next.has(payload.key) && next.size >= MAX_BULK_REQUEST_ITEMS) fitted = false
      else next.set(payload.key, payload)
    }
    picked.value = next
    return fitted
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

  return { selecting, count, items, isSelected, toggle, selectAll, clear, start, stop }
}

export type BulkSelection = ReturnType<typeof useBulkSelection>
