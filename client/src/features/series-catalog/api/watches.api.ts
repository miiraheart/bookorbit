import type { AuthorHit, CalendarFeed, FollowAuthorPayload, FollowSeriesPayload, MonitorVolumePayload, SeriesFollowPromptItem, UpcomingCalendar, UpdateWatchPayload, Watch, WatchUpgrade, WatchUpgradeOffer } from '@bookorbit/types'
import { apiJson, apiSend, jsonBody } from '@/lib/api-json'

const BASE = '/api/v1/watches'

export function fetchWatches(): Promise<Watch[]> {
  return apiJson<Watch[]>(BASE, undefined, 'seriesCatalog.loadFailed')
}

export function followSeries(seriesId: number, payload: FollowSeriesPayload): Promise<Watch> {
  return apiJson<Watch>(`${BASE}/series/${seriesId}`, jsonBody('POST', payload), 'seriesCatalog.followFailed')
}

export function monitorVolume(seriesId: number, volumeId: number, payload: MonitorVolumePayload): Promise<Watch> {
  return apiJson<Watch>(`${BASE}/series/${seriesId}/volumes/${volumeId}`, jsonBody('POST', payload), 'seriesCatalog.followFailed')
}

export function updateWatch(watchId: number, payload: UpdateWatchPayload): Promise<Watch> {
  return apiJson<Watch>(`${BASE}/${watchId}`, jsonBody('PATCH', payload), 'seriesCatalog.followFailed')
}

export function stopWatch(watchId: number): Promise<void> {
  return apiSend(`${BASE}/${watchId}`, { method: 'DELETE' }, 'seriesCatalog.followFailed')
}

export function fetchUpcoming(from?: string, to?: string): Promise<UpcomingCalendar> {
  const query = new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString()
  return apiJson<UpcomingCalendar>(`${BASE}/calendar${query ? `?${query}` : ''}`, undefined, 'seriesCatalog.loadFailed')
}

export function fetchCalendarFeed(rotate = false): Promise<CalendarFeed> {
  return rotate
    ? apiJson<CalendarFeed>(`${BASE}/calendar/feed/rotate`, jsonBody('POST', {}), 'seriesCatalog.loadFailed')
    : apiJson<CalendarFeed>(`${BASE}/calendar/feed`, undefined, 'seriesCatalog.loadFailed')
}

export function fetchFollowPrompts(): Promise<SeriesFollowPromptItem[]> {
  return apiJson<SeriesFollowPromptItem[]>(`${BASE}/prompts`, undefined, 'seriesCatalog.loadFailed')
}

export function declineFollowPrompt(promptId: number): Promise<void> {
  return apiSend(`${BASE}/prompts/${promptId}/decline`, jsonBody('POST', {}), 'seriesCatalog.saveFailed')
}

export function fetchUpgrades(): Promise<WatchUpgrade[]> {
  return apiJson<WatchUpgrade[]>(`${BASE}/upgrades`, undefined, 'seriesCatalog.loadFailed')
}

export function keepBothCopies(upgradeId: number): Promise<void> {
  return apiSend(`${BASE}/upgrades/${upgradeId}/keep`, { method: 'POST' }, 'seriesCatalog.saveFailed')
}

export function removeOldCopy(upgradeId: number): Promise<void> {
  return apiSend(`${BASE}/upgrades/${upgradeId}/remove-old`, { method: 'POST' }, 'seriesCatalog.saveFailed')
}

export function searchAuthors(query: string): Promise<AuthorHit[]> {
  return apiJson<AuthorHit[]>(`${BASE}/authors/search?${new URLSearchParams({ q: query }).toString()}`, undefined, 'seriesCatalog.loadFailed')
}

export function followAuthor(payload: FollowAuthorPayload): Promise<Watch> {
  return apiJson<Watch>(`${BASE}/authors`, jsonBody('POST', payload), 'seriesCatalog.followFailed')
}

export function fetchUpgradeOffers(): Promise<WatchUpgradeOffer[]> {
  return apiJson<WatchUpgradeOffer[]>(`${BASE}/upgrade-offers`, undefined, 'seriesCatalog.loadFailed')
}

export function requestBetterEdition(trackId: number): Promise<{ requestId: number }> {
  return apiJson<{ requestId: number }>(`${BASE}/tracks/${trackId}/better-edition`, jsonBody('POST', {}), 'seriesCatalog.saveFailed')
}
