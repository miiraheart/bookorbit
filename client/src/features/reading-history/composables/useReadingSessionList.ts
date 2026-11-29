import { computed, onScopeDispose, ref, shallowRef, toValue, watch, type MaybeRefOrGetter } from 'vue'
import type { ReadingSessionListItem } from '@bookorbit/types'
import { fetchReadingSessions, type ReadingSessionListParams } from '../api/reading-sessions.api'

export const READING_SESSION_PAGE_SIZE = 50

/** A reader's sessions, newest first, a page at a time. New filters start over and cancel what is in flight. */
export function useReadingSessionList(params: MaybeRefOrGetter<ReadingSessionListParams>) {
  const items = shallowRef<ReadingSessionListItem[]>([])
  const total = ref(0)
  const loaded = ref(false)
  const loading = ref(false)
  const error = ref(false)
  let controller: AbortController | null = null

  const hasMore = computed(() => items.value.length < total.value)

  async function load(reset: boolean) {
    controller?.abort()
    const current = new AbortController()
    controller = current
    loading.value = true
    error.value = false
    try {
      const offset = reset ? 0 : items.value.length
      const page = await fetchReadingSessions(toValue(params), offset, READING_SESSION_PAGE_SIZE, current.signal)
      if (current.signal.aborted) return
      const known = reset ? new Set<number>() : new Set(items.value.map((item) => item.id))
      const fresh = page.items.filter((item) => !known.has(item.id))
      items.value = reset ? fresh : [...items.value, ...fresh]
      total.value = page.total
      loaded.value = true
    } catch {
      if (!current.signal.aborted) error.value = true
    } finally {
      if (controller === current) {
        loading.value = false
        controller = null
      }
    }
  }

  function refresh() {
    void load(true)
  }

  function loadMore() {
    if (loading.value || !hasMore.value) return
    void load(false)
  }

  watch(() => [toValue(params).source, toValue(params).kind], refresh, { immediate: true })
  onScopeDispose(() => controller?.abort())

  return { items, total, loaded, loading, error, hasMore, refresh, loadMore }
}
