import type { DiscoverLanguageFilter, DiscoverOverview, DiscoverRefreshStatus, DiscoverTabKey, DiscoverTabPage } from '@bookorbit/types'
import { apiJson } from '@/lib/api-json'

const BASE = '/api/v1/discover'
const ADMIN_REFRESH = '/api/v1/admin/discover/refresh'

export function fetchDiscoverOverview(): Promise<DiscoverOverview> {
  return apiJson<DiscoverOverview>(BASE, undefined, 'discover.loadFailed')
}

export function fetchDiscoverTab(tab: DiscoverTabKey, lang: DiscoverLanguageFilter): Promise<DiscoverTabPage> {
  const query = new URLSearchParams({ lang })
  return apiJson<DiscoverTabPage>(`${BASE}/tabs/${encodeURIComponent(tab)}?${query}`, undefined, 'discover.loadFailed')
}

/** Starts a full pass in the background (admins only); the answer is the run's status at once. */
export function startDiscoverRefresh(): Promise<DiscoverRefreshStatus> {
  return apiJson<DiscoverRefreshStatus>(ADMIN_REFRESH, { method: 'POST' }, 'discover.refreshFailed')
}

export function fetchDiscoverRefreshStatus(): Promise<DiscoverRefreshStatus> {
  return apiJson<DiscoverRefreshStatus>(ADMIN_REFRESH, undefined, 'discover.loadFailed')
}
