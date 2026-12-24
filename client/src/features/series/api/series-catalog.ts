import { api } from '@/lib/api'
import type { PickSeriesCatalogLinkPayload, SeriesCatalogLink, SeriesCatalogPage, SeriesCatalogReviewPage } from '@bookorbit/types'

/** The full series as this reader sees it; `all` adds box sets, other editions and unnumbered records. */
export async function fetchSeriesCatalog(seriesId: number, query: { page: number; all: boolean }): Promise<SeriesCatalogPage> {
  const res = await api(`/api/v1/series/${seriesId}/catalog?page=${query.page}${query.all ? '&all=true' : ''}`)
  if (!res.ok) throw new Error(`Failed to load the full series: ${res.status}`)
  return res.json()
}

/** Series waiting for a person to pick which Hardcover series they are, a page at a time. */
export async function fetchSeriesCatalogReview(after: number): Promise<SeriesCatalogReviewPage> {
  const res = await api(`/api/v1/series/catalog/review${after > 0 ? `?after=${after}` : ''}`)
  if (!res.ok) throw new Error(`Failed to load the series to pick: ${res.status}`)
  return res.json()
}

/** Ties a series to one of the Hardcover series offered, or records that it is not on Hardcover. */
export async function pickSeriesCatalogLink(seriesId: number, payload: PickSeriesCatalogLinkPayload): Promise<SeriesCatalogLink> {
  const res = await api(`/api/v1/series/${seriesId}/catalog/link`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!res.ok) throw new Error(`Failed to save the series choice: ${res.status}`)
  return res.json()
}
