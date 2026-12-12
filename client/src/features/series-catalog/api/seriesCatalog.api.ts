import type {
  AddSeriesVolumePayload,
  BookSeriesStrip,
  MySeriesResponse,
  ReadBackfillReport,
  SeriesMatchCandidate,
  SeriesRefreshResult,
  ReadSyncState,
  SeriesSettings,
  SeriesTimeline,
  UpdateSeriesCatalogPayload,
  UpdateSeriesVolumePayload,
} from '@bookorbit/types'
import { apiJson, apiSend, jsonBody } from '@/lib/api-json'

const BASE = '/api/v1/series-catalog'

export function fetchSeriesTimeline(seriesId: number, order = 'series'): Promise<SeriesTimeline> {
  return apiJson<SeriesTimeline>(`${BASE}/${seriesId}/timeline?order=${encodeURIComponent(order)}`, undefined, 'seriesCatalog.loadFailed')
}

export function fetchMySeries(): Promise<MySeriesResponse> {
  return apiJson<MySeriesResponse>(`${BASE}/mine`, undefined, 'seriesCatalog.loadFailed')
}

export async function fetchBookSeriesStrip(bookId: number): Promise<BookSeriesStrip | null> {
  return (await apiJson<{ strip: BookSeriesStrip | null }>(`${BASE}/books/${bookId}/strip`, undefined, 'seriesCatalog.loadFailed')).strip
}

export function refreshSeries(seriesId: number): Promise<SeriesRefreshResult> {
  return apiJson<SeriesRefreshResult>(`${BASE}/${seriesId}/refresh`, jsonBody('POST', {}), 'seriesCatalog.refreshFailed')
}

export function updateSeriesCatalog(seriesId: number, payload: UpdateSeriesCatalogPayload): Promise<void> {
  return apiSend(`${BASE}/${seriesId}`, jsonBody('PATCH', payload), 'seriesCatalog.saveFailed')
}

export function addSeriesVolume(seriesId: number, payload: AddSeriesVolumePayload): Promise<{ id: number }> {
  return apiJson<{ id: number }>(`${BASE}/${seriesId}/volumes`, jsonBody('POST', payload), 'seriesCatalog.saveFailed')
}

export function updateSeriesVolume(volumeId: number, payload: UpdateSeriesVolumePayload): Promise<void> {
  return apiSend(`${BASE}/volumes/${volumeId}`, jsonBody('PATCH', payload), 'seriesCatalog.saveFailed')
}

export function linkVolumeBook(volumeId: number, bookId: number): Promise<void> {
  return apiSend(`${BASE}/volumes/${volumeId}/books`, jsonBody('POST', { bookId }), 'seriesCatalog.saveFailed')
}

export function unlinkVolumeBook(volumeId: number, bookId: number): Promise<void> {
  return apiSend(`${BASE}/volumes/${volumeId}/books/${bookId}`, { method: 'DELETE' }, 'seriesCatalog.saveFailed')
}

export function fetchSeriesMatches(seriesId?: number): Promise<SeriesMatchCandidate[]> {
  return apiJson<SeriesMatchCandidate[]>(`${BASE}/matches${seriesId ? `?seriesId=${seriesId}` : ''}`, undefined, 'seriesCatalog.loadFailed')
}

export function resolveSeriesMatch(matchId: number, accept: boolean): Promise<void> {
  return apiSend(`${BASE}/matches/${matchId}/${accept ? 'accept' : 'reject'}`, jsonBody('POST', {}), 'seriesCatalog.saveFailed')
}

export function markVolumesRead(seriesId: number, volumeIds: number[], read: boolean): Promise<void> {
  return apiSend(`${BASE}/${seriesId}/read`, jsonBody('POST', { volumeIds, read }), 'seriesCatalog.saveFailed')
}

export function createReadingOrder(seriesId: number, name: string, volumeIds: number[]): Promise<{ id: number }> {
  return apiJson<{ id: number }>(`${BASE}/${seriesId}/orders`, jsonBody('POST', { name, volumeIds }), 'seriesCatalog.saveFailed')
}

export function updateReadingOrder(seriesId: number, orderId: number, payload: { name?: string; volumeIds?: number[] }): Promise<void> {
  return apiSend(`${BASE}/${seriesId}/orders/${orderId}`, jsonBody('PATCH', payload), 'seriesCatalog.saveFailed')
}

export function deleteReadingOrder(seriesId: number, orderId: number): Promise<void> {
  return apiSend(`${BASE}/${seriesId}/orders/${orderId}`, { method: 'DELETE' }, 'seriesCatalog.saveFailed')
}

/** A preview, or, with her confirm, the catch-up applied. */
export function runReadBackfill(dryRun: boolean): Promise<ReadBackfillReport> {
  return apiJson<ReadBackfillReport>(`${BASE}/read-backfill`, jsonBody('POST', dryRun ? { dryRun } : { dryRun, confirmed: true }), 'seriesCatalog.backfillFailed')
}

export function fetchReadSync(): Promise<ReadSyncState> {
  return apiJson<ReadSyncState>(`${BASE}/read-sync`, undefined, 'seriesCatalog.loadFailed')
}

export function fetchSeriesSettings(): Promise<SeriesSettings> {
  return apiJson<SeriesSettings>(`${BASE}/settings`, undefined, 'seriesCatalog.loadFailed')
}

export function saveSeriesSettings(settings: SeriesSettings): Promise<SeriesSettings> {
  return apiJson<SeriesSettings>(`${BASE}/settings`, jsonBody('PUT', settings), 'seriesCatalog.saveFailed')
}

/** Merges library series into one, through the library's own series merge. */
export function mergeLibrarySeries(targetSeriesId: number, sourceSeriesIds: number[]): Promise<unknown> {
  return apiJson<unknown>('/api/v1/entity-manager/series/merge', jsonBody('POST', { targetEntityId: targetSeriesId, sourceEntityIds: sourceSeriesIds }), 'seriesCatalog.saveFailed')
}
