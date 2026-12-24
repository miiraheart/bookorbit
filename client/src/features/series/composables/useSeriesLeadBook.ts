import { ref, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { BookDetail, SeriesIndex, SeriesUnit } from '@bookorbit/types'

import { api } from '@/lib/api'
import { fetchSeriesBooks } from '../api/series'
import { MAX_VISIBLE as MAX_STACK_VISIBLE } from './useCoverStack'

export interface SeriesLeadBook {
  id: number
  title: string | null
  seriesIndex: string | null
  seriesUnit: SeriesUnit | null
  seriesVolumeIndex: SeriesIndex | null
  publishedYear: number | null
  language: string | null
  rating: number | null
  genres: string[]
  description: string | null
}

/** The first book of a series, with its synopsis, and the covers shown stacked beside it. */
export function useSeriesLeadBook(seriesId: Readonly<Ref<number | null>>, libraryId: Readonly<Ref<number | null>>) {
  const { t } = useI18n()
  const leadBook = ref<SeriesLeadBook | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)
  const coverBookIds = ref<number[]>([])
  /** Counts the loads, so a screen can start afresh on each one even when the last is still running. */
  const loadId = ref(0)

  async function load(preserveCurrent = false) {
    const token = ++loadId.value
    if (seriesId.value == null) {
      leadBook.value = null
      error.value = null
      loading.value = false
      coverBookIds.value = []
      return
    }

    loading.value = true
    error.value = null
    if (!preserveCurrent) {
      leadBook.value = null
      coverBookIds.value = []
    }

    try {
      const firstPage = await fetchSeriesBooks(seriesId.value, {
        page: 0,
        size: MAX_STACK_VISIBLE,
        sort: 'seriesIndex',
        order: 'asc',
        libraryId: libraryId.value,
        collapseLinked: true,
      })

      if (token !== loadId.value) return
      coverBookIds.value = firstPage.items
        .filter((book) => book.hasCover)
        .map((book) => book.id)
        .slice(0, MAX_STACK_VISIBLE)
      const firstBook = firstPage.items[0]

      if (!firstBook) {
        leadBook.value = null
        return
      }

      const baseLeadBook = {
        id: firstBook.id,
        title: firstBook.title,
        seriesIndex: firstBook.seriesIndex,
        seriesUnit: firstBook.seriesUnit ?? null,
        seriesVolumeIndex: firstBook.seriesVolumeIndex ?? null,
        publishedYear: firstBook.publishedYear,
        language: firstBook.language,
        rating: firstBook.rating,
        genres: firstBook.genres,
        description: null,
      }
      leadBook.value = baseLeadBook

      const detailResponse = await api(`/api/v1/books/${firstBook.id}`)
      if (token !== loadId.value) return

      if (!detailResponse.ok) return

      const detail = (await detailResponse.json()) as BookDetail
      leadBook.value = {
        id: firstBook.id,
        title: detail.title ?? firstBook.title,
        seriesIndex: firstBook.seriesIndex,
        seriesUnit: firstBook.seriesUnit ?? null,
        seriesVolumeIndex: firstBook.seriesVolumeIndex ?? null,
        publishedYear: detail.publishedYear ?? firstBook.publishedYear,
        language: detail.language ?? firstBook.language,
        rating: detail.rating ?? firstBook.rating,
        genres: detail.genres.length > 0 ? detail.genres : firstBook.genres,
        description: detail.description,
      }
    } catch (err) {
      if (token !== loadId.value) return
      error.value = err instanceof Error ? err.message : t('series.detail.leadBookLoadError')
    } finally {
      if (token === loadId.value) loading.value = false
    }
  }

  watch(
    [seriesId, libraryId],
    ([nextSeriesId], [prevSeriesId]) => {
      void load(nextSeriesId === prevSeriesId)
    },
    { immediate: true },
  )

  return { leadBook, loadId, loading, error, coverBookIds, load }
}
