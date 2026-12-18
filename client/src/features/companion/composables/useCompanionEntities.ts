import { ref, toValue, watch, type MaybeRefOrGetter } from 'vue'
import type { CompanionEntitySort, CompanionEntitySummary, StoryGuideEntityKind } from '@bookorbit/types'
import { getCompanionEntities } from '../api/companion.api'

/** The met entities of a book, a page at a time, for a sort and a kind. A change of either starts over. */
export function useCompanionEntities(
  bookId: MaybeRefOrGetter<number>,
  sort: MaybeRefOrGetter<CompanionEntitySort>,
  kind: MaybeRefOrGetter<StoryGuideEntityKind | null>,
  revision: MaybeRefOrGetter<number>,
) {
  const items = ref<CompanionEntitySummary[]>([])
  const total = ref(0)
  const nextCursor = ref<string | null>(null)
  const loading = ref(false)
  const failed = ref(false)
  let asked = 0

  async function fetchPage(cursor: string | null) {
    const ask = ++asked
    loading.value = true
    failed.value = false
    try {
      const page = await getCompanionEntities(toValue(bookId), { sort: toValue(sort), kind: toValue(kind), cursor })
      if (ask !== asked) return
      items.value = cursor ? [...items.value, ...page.items] : page.items
      total.value = page.total
      nextCursor.value = page.nextCursor
    } catch {
      if (ask !== asked) return
      items.value = []
      nextCursor.value = null
      failed.value = true
    } finally {
      if (ask === asked) loading.value = false
    }
  }

  function reload() {
    items.value = []
    nextCursor.value = null
    void fetchPage(null)
  }

  function loadMore() {
    if (nextCursor.value && !loading.value) void fetchPage(nextCursor.value)
  }

  watch([() => toValue(bookId), () => toValue(sort), () => toValue(kind), () => toValue(revision)], reload, { immediate: true })

  return { items, total, nextCursor, loading, failed, reload, loadMore }
}
