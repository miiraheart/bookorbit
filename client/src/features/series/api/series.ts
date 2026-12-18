import { api } from '@/lib/api'
import type { SeriesBooksPage, SeriesPage, SeriesReadingOrderState, SeriesUnitClass, SetSeriesReadingOrderPayload } from '@bookorbit/types'
import type { CompletionStatus, SeriesBookRequestSort, SeriesListSort, SortDirection } from '../types/series'

type ListSeriesParams = {
  q?: string
  page: number
  size: number
  sort: SeriesListSort
  order: SortDirection
  libraryId?: number | null
  completionStatus?: CompletionStatus | null
  author?: string | null
}

type ListSeriesBooksParams = {
  page: number
  size: number
  sort: SeriesBookRequestSort
  order: SortDirection
  libraryId?: number | null
  /** Folds linked editions into one card. Servers without editions support reject it. */
  collapseLinked?: boolean
  /** Volumes (with unclassified books) or chapters (with issues); omitted lists every book. */
  unit?: SeriesUnitClass | null
}

function toQuery(params: Record<string, unknown>): string {
  const entries = Object.entries(params).filter(([, v]) => v != null && v !== '')
  return new URLSearchParams(entries.map(([k, v]) => [k, String(v)])).toString()
}

export async function fetchSeries(params: ListSeriesParams): Promise<SeriesPage> {
  const qs = toQuery(params)
  const res = await api(`/api/v1/series?${qs}`)
  if (!res.ok) throw new Error(`Failed to fetch series: ${res.status}`)
  return res.json()
}

export async function fetchSeriesBooks(seriesId: number, params: ListSeriesBooksParams): Promise<SeriesBooksPage> {
  const qs = toQuery({ ...params, collapseLinked: params.collapseLinked ? 'true' : undefined })
  const res = await api(`/api/v1/series/${seriesId}/books?${qs}`)
  if (!res.ok) throw new Error(`Failed to fetch series books: ${res.status}`)
  return res.json()
}

/** Moves one position in this reader's own order, to the start, or back to series order. */
export async function setSeriesReadingOrder(seriesId: number, payload: SetSeriesReadingOrderPayload): Promise<SeriesReadingOrderState> {
  const res = await api(`/api/v1/series/${seriesId}/reading-order`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!res.ok) throw new Error(`Failed to save reading order: ${res.status}`)
  return res.json()
}
