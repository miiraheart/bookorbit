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
  let order = ''
  let generation = 0
  let latest: Promise<void> = Promise.resolve()
  let reloading: Promise<void> = Promise.resolve()
  let again = false
  /** Set once the whole list was asked for: a reload then reads all of it, not only the pages shown before. */
  let whole = false
  const refreshing = ref(false)

  /** Asks for the pages one after the other and shows them together, so a longer list never shrinks while it is read again. */
  function read(from: number, to: number, wantAll = all.value): Promise<void> {
    latest = run(++generation, from, to, wantAll)
    return latest
  }

  /** A read that a newer one replaced ends with the newer one, so its caller sees the list that won. */
  async function run(current: number, from: number, to: number, wantAll: boolean): Promise<void> {
    if (seriesId.value === null) return
    loading.value = true
    failed.value = false
    try {
      let read: SeriesSlot[] = from === 0 ? [] : [...slots.value]
      let seen = order
      let restarted = false
      let next = from
      let answer: SeriesCatalogPage
      for (;;) {
        answer = await fetchSeriesCatalog(seriesId.value, { page: next, all: wantAll })
        if (current !== generation) return latest
        // Places moved since the page before, so one may sit behind the cut: once per read, start over.
        if (next > 0 && answer.order !== seen && !restarted) {
          restarted = true
          to = Math.max(to, next)
          next = 0
          read = []
          continue
        }
        seen = answer.order
        const known = new Set(read.map(slotKey))
        read.push(...answer.items.filter((slot) => !known.has(slotKey(slot))))
        if (answer.items.length === 0 || read.length >= answer.total || next >= to) break
        next++
      }
      order = seen
      all.value = wantAll
      slots.value = read
      // A page that came back empty ends the list, whatever the count said when it was asked.
      total.value = answer.items.length > 0 ? answer.total : slots.value.length
      summary.value = answer.summary
      page = next
    } catch {
      if (current === generation) failed.value = true
    } finally {
      if (current === generation) {
        loading.value = false
        settled.value = true
      }
    }
  }

  function load(): Promise<void> {
    whole = false
    return read(0, 0)
  }

  /** Reads again every page already shown. One at a time: a change while it runs asks for one more after it. */
  function reload(): Promise<void> {
    again = refreshing.value
    if (!refreshing.value) reloading = readAgain()
    return reloading
  }

  async function readAgain(): Promise<void> {
    refreshing.value = true
    do {
      again = false
      await read(0, whole ? Number.MAX_SAFE_INTEGER : page)
    } while (again)
    refreshing.value = false
  }

  async function loadMore(): Promise<void> {
    if (!loading.value && hasMore.value) await read(page + 1, page + 1)
  }

  /** Loads the whole list, for what acts on every book of it; says whether all of it is in. */
  async function loadRest(): Promise<boolean> {
    whole = true
    await latest
    if (hasMore.value) await read(page + 1, Number.MAX_SAFE_INTEGER)
    return !hasMore.value && !failed.value
  }

  function showAll(value: boolean): Promise<void> {
    whole = false
    return read(0, 0, value)
  }

  function updateBook(updated: BookCard) {
    // A reload under way may have been answered before this change.
    again = refreshing.value
    slots.value = slots.value.map((slot) => {
      if (!('book' in slot) || slot.book.id !== updated.id) return slot
      if (slot.kind === 'extra') return { ...slot, book: updated }
      return { ...slot, book: updated, read: updated.readStatus?.status === 'read' || slot.otherCopyRead }
    })
  }

  return { summary, slots, all, loading, refreshing, failed, settled, hasMore, available, load, reload, loadMore, loadRest, showAll, updateBook }
}
