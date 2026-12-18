import { ref } from 'vue'
import type { SeriesCatalogReviewItem } from '@bookorbit/types'

import { fetchSeriesCatalogReview, pickSeriesCatalogLink } from '../api/series-catalog'

/** The series waiting for a person to pick their Hardcover series, loaded a page at a time. */
export function useSeriesCatalogReview() {
  const items = ref<SeriesCatalogReviewItem[]>([])
  const nextAfter = ref<number | null>(null)
  const loading = ref(false)
  const failed = ref(false)
  let generation = 0

  async function load(more = false): Promise<void> {
    const current = ++generation
    loading.value = true
    failed.value = false
    try {
      const page = await fetchSeriesCatalogReview(more ? (nextAfter.value ?? 0) : 0)
      if (current !== generation) return
      items.value = more ? [...items.value, ...page.items] : page.items
      nextAfter.value = page.nextAfter
    } catch {
      if (current === generation) failed.value = true
    } finally {
      if (current === generation) loading.value = false
    }
  }

  /** Saves the choice and takes the series off the list. */
  async function pick(seriesId: number, providerSeriesId: string | null): Promise<void> {
    await pickSeriesCatalogLink(seriesId, { providerSeriesId })
    items.value = items.value.filter((item) => item.seriesId !== seriesId)
  }

  return { items, nextAfter, loading, failed, load, pick }
}
