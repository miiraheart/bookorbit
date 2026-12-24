import { computed, ref, type Ref } from 'vue'
import type { BookCard, SeriesCatalogSummary, SeriesSlot } from '@bookorbit/types'

import { fetchSeriesCatalog } from '../api/series-catalog'

/** The full series of the page, owned or not, loaded a page at a time. */
export function useSeriesCatalog(seriesId: Ref<number | null>) {
  const summary = ref<SeriesCatalogSummary | null>(null)
  const slots = ref<SeriesSlot[]>([])
  const total = ref(0)
  const all = ref(false)
  const loading = ref(false)
  const failed = ref(false)
  /** The first answer, good or bad, is in: until then the page cannot tell which view it opens on. */
  const settled = ref(false)
  const hasMore = computed(() => slots.value.length < total.value && !failed.value)
  const available = computed(() => summary.value?.state === 'linked' && total.value > 0)
  let page = 0
  let generation = 0

  async function read(nextPage: number): Promise<void> {
    if (seriesId.value === null) return
    const current = ++generation
    loading.value = true
    failed.value = false
    try {
      const answer = await fetchSeriesCatalog(seriesId.value, { page: nextPage, all: all.value })
      if (current !== generation) return
      slots.value = nextPage === 0 ? answer.items : [...slots.value, ...answer.items]
      // A page that came back empty ends the list, whatever the count said when it was asked.
      total.value = answer.items.length > 0 ? answer.total : slots.value.length
      summary.value = answer.summary
      page = nextPage
    } catch {
      if (current === generation) failed.value = true
    } finally {
      if (current === generation) {
        loading.value = false
        settled.value = true
      }
    }
  }

  const load = () => read(0)

  async function loadMore(): Promise<void> {
    if (!loading.value && hasMore.value) await read(page + 1)
  }

  async function showAll(value: boolean): Promise<void> {
    all.value = value
    await read(0)
  }

  function updateBook(updated: BookCard) {
    slots.value = slots.value.map((slot) => {
      if (!('book' in slot) || slot.book.id !== updated.id) return slot
      if (slot.kind === 'extra') return { ...slot, book: updated }
      // Another copy may be the one that was read, so only a lone copy can stop counting as read.
      return { ...slot, book: updated, read: updated.readStatus?.status === 'read' || (slot.read && slot.otherCopies > 0) }
    })
  }

  return { summary, slots, all, loading, failed, settled, hasMore, available, load, loadMore, showAll, updateBook }
}
