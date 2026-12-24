import { ref } from 'vue'
import type {
  BookSeriesIndexSuggestions,
  SeriesIndexMembershipSuggestions,
  SeriesUnnumberedBooks,
  SetSeriesIndexesRequest,
  SetSeriesIndexesResult,
} from '@bookorbit/types'
import { api } from '@/lib/api'

/** Positions a book's title and folder suggest for the series it has no position in. */
export function useBookSeriesIndexSuggestions() {
  const result = ref<BookSeriesIndexSuggestions | null>(null)
  let request = 0

  async function load(bookId: number): Promise<void> {
    const current = ++request
    try {
      const res = await api(`/api/v1/series/index-suggestions?bookId=${bookId}`)
      if (current !== request) return
      result.value = res.ok ? ((await res.json()) as BookSeriesIndexSuggestions) : null
    } catch {
      if (current === request) result.value = null
    }
  }

  function forSeries(seriesName: string): SeriesIndexMembershipSuggestions | null {
    const key = normalizeSeriesName(seriesName)
    if (!key) return null
    return result.value?.memberships.find((membership) => normalizeSeriesName(membership.seriesName) === key) ?? null
  }

  return { result, load, forSeries }
}

/** The books of one series with no position, and the write that fills the chosen ones. */
export function useSeriesUnnumbered() {
  const loading = ref(false)
  const saving = ref(false)
  const failed = ref(false)
  const result = ref<SeriesUnnumberedBooks | null>(null)
  let generation = 0

  /** One page of the series' unnumbered books. False when a newer load started meanwhile, whose answer wins. */
  async function load(seriesId: number, offset = 0): Promise<boolean> {
    const current = ++generation
    loading.value = true
    failed.value = false
    try {
      const res = await api(`/api/v1/series/${seriesId}/unnumbered${offset > 0 ? `?offset=${offset}` : ''}`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const page = (await res.json()) as SeriesUnnumberedBooks
      if (current !== generation) return false
      result.value = page
      return true
    } catch {
      if (current !== generation) return false
      result.value = null
      failed.value = true
      return true
    } finally {
      if (current === generation) loading.value = false
    }
  }

  async function save(seriesId: number, items: SetSeriesIndexesRequest['items']): Promise<SetSeriesIndexesResult> {
    saving.value = true
    try {
      const res = await api(`/api/v1/series/${seriesId}/members/index`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items } satisfies SetSeriesIndexesRequest),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return (await res.json()) as SetSeriesIndexesResult
    } finally {
      saving.value = false
    }
  }

  return { loading, saving, failed, result, load, save }
}

function normalizeSeriesName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLocaleLowerCase()
}
