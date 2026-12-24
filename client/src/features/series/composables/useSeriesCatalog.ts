import { computed, ref, type Ref } from 'vue'
import type { BookCard, SeriesCatalogPage, SeriesCatalogSummary, SeriesSlot } from '@bookorbit/types'

import { fetchSeriesCatalog } from '../api/series-catalog'

const slotKey = (slot: SeriesSlot) => (slot.kind === 'extra' ? `book-${slot.book.id}` : `entry-${slot.entry.id}`)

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

  /** Asks for the pages one after the other and shows them together, so a longer list never shrinks while it is read again. */
  async function read(from: number, to: number, wantAll = all.value): Promise<void> {
    if (seriesId.value === null) return
    const current = ++generation
    loading.value = true
    failed.value = false
    try {
      const read: SeriesSlot[] = from === 0 ? [] : [...slots.value]
      let answer: SeriesCatalogPage
      let next = from
      do {
        answer = await fetchSeriesCatalog(seriesId.value, { page: next, all: wantAll })
        if (current !== generation) return
        // A list worked out again between two pages may name a book twice.
        const known = new Set(read.map(slotKey))
        read.push(...answer.items.filter((slot) => !known.has(slotKey(slot))))
      } while (answer.items.length > 0 && read.length < answer.total && next++ < to)
      all.value = wantAll
      slots.value = read
      // A page that came back empty ends the list, whatever the count said when it was asked.
      total.value = answer.items.length > 0 ? answer.total : slots.value.length
      summary.value = answer.summary
      page = Math.min(next, to)
    } catch {
      if (current === generation) failed.value = true
    } finally {
      if (current === generation) {
        loading.value = false
        settled.value = true
      }
    }
  }

  const load = () => read(0, 0)

  /** Reads again every page already shown, after something changed. */
  const reload = () => read(0, page)

  async function loadMore(): Promise<void> {
    if (!loading.value && hasMore.value) await read(page + 1, page + 1)
  }

  /** The whole list, for what acts on every book of it. */
  async function loadRest(): Promise<void> {
    if (hasMore.value) await read(page + 1, Number.MAX_SAFE_INTEGER)
  }

  const showAll = (value: boolean) => read(0, 0, value)

  function updateBook(updated: BookCard) {
    slots.value = slots.value.map((slot) => {
      if (!('book' in slot) || slot.book.id !== updated.id) return slot
      if (slot.kind === 'extra') return { ...slot, book: updated }
      return { ...slot, book: updated, read: updated.readStatus?.status === 'read' || slot.otherCopyRead }
    })
  }

  return { summary, slots, all, loading, failed, settled, hasMore, available, load, reload, loadMore, loadRest, showAll, updateBook }
}
