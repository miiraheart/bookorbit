import { api } from '@/lib/api'
import type { PickSeriesCatalogLinkPayload, SeriesCatalogLink, SeriesCatalogReviewPage } from '@bookorbit/types'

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
