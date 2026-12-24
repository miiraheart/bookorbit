import type {
  DiscoverBookDetail,
  DiscoverGridSort,
  DiscoverHiddenKind,
  DiscoverLanguageFilter,
  DiscoverListPage,
  DiscoverOverview,
  DiscoverRefreshStatus,
  DiscoverShelfGrid,
  DiscoverShelfPreferences,
  DiscoverTabKey,
  DiscoverTabPage,
  DiscoverSourceKey,
  DiscoverSourceSave,
  DiscoverSourceStatus,
  DiscoverSourceTest,
} from '@bookorbit/types'
import { apiJson, jsonBody } from '@/lib/api-json'

const BASE = '/api/v1/discover'
const ADMIN_REFRESH = '/api/v1/admin/discover/refresh'

export function fetchDiscoverOverview(): Promise<DiscoverOverview> {
  return apiJson<DiscoverOverview>(BASE, undefined, 'discover.loadFailed')
}

export function fetchDiscoverTab(tab: DiscoverTabKey, lang: DiscoverLanguageFilter): Promise<DiscoverTabPage> {
  const query = new URLSearchParams({ lang })
  return apiJson<DiscoverTabPage>(`${BASE}/tabs/${encodeURIComponent(tab)}?${query}`, undefined, 'discover.loadFailed')
}

/** "See all": one shelf of one tab in full. */
export function fetchDiscoverShelf(
  id: string,
  tab: DiscoverTabKey,
  lang: DiscoverLanguageFilter,
  sort: DiscoverGridSort,
): Promise<DiscoverShelfGrid> {
  const query = new URLSearchParams({ tab, lang, sort })
  return apiJson<DiscoverShelfGrid>(`${BASE}/shelves/${encodeURIComponent(id)}?${query}`, undefined, 'discover.grid.failed')
}

export function fetchDiscoverList(id: string, lang: DiscoverLanguageFilter = 'all'): Promise<DiscoverListPage> {
  return apiJson<DiscoverListPage>(`${BASE}/lists/${encodeURIComponent(id)}?${new URLSearchParams({ lang })}`, undefined, 'discover.list.failed')
}

/** The list's next 100 books, read from Goodreads on demand within the user's allowance. */
export function loadMoreDiscoverList(id: string, lang: DiscoverLanguageFilter = 'all'): Promise<DiscoverListPage> {
  return apiJson<DiscoverListPage>(
    `${BASE}/lists/${encodeURIComponent(id)}/more?${new URLSearchParams({ lang })}`,
    { method: 'POST' },
    'discover.list.failed',
  )
}

/** `lang` 'fr' shows the book's French edition (title, cover, ISBN) when one is known. */
export function fetchDiscoverBook(goodreadsId: string, lang: DiscoverLanguageFilter = 'all'): Promise<DiscoverBookDetail> {
  return apiJson<DiscoverBookDetail>(
    `${BASE}/books/${encodeURIComponent(goodreadsId)}?${new URLSearchParams({ lang })}`,
    undefined,
    'discover.sheet.failed',
  )
}

export function fetchDiscoverPreferences(): Promise<DiscoverShelfPreferences> {
  return apiJson<DiscoverShelfPreferences>(`${BASE}/preferences`, undefined, 'discover.hidden.failed')
}

/** Hides one book, author or list on top of what is stored; the answer is everything stored after it. */
export function hideDiscoverEntry(kind: DiscoverHiddenKind, entry: { key: string; label: string }): Promise<DiscoverShelfPreferences> {
  return apiJson<DiscoverShelfPreferences>(`${BASE}/preferences/hidden/${kind}`, jsonBody('POST', entry), 'discover.hidden.failed')
}

/** Shows one hidden book, author or list again; the rest stays as stored. */
export function unhideDiscoverEntry(kind: DiscoverHiddenKind, key: string): Promise<DiscoverShelfPreferences> {
  return apiJson<DiscoverShelfPreferences>(
    `${BASE}/preferences/hidden/${kind}?${new URLSearchParams({ key })}`,
    { method: 'DELETE' },
    'discover.hidden.failed',
  )
}

/** Saves her shelf choices; her hidden books and authors stay as stored. */
export function saveDiscoverPreferences(preferences: Pick<DiscoverShelfPreferences, 'order' | 'hidden'>): Promise<DiscoverShelfPreferences> {
  return apiJson<DiscoverShelfPreferences>(`${BASE}/preferences`, jsonBody('PUT', preferences), 'discover.customize.failed')
}

/** Starts a full pass in the background (admins only); the answer is the run's status at once. */
const ADMIN_SOURCES = '/api/v1/admin/discover/sources'

export function fetchDiscoverSources(): Promise<DiscoverSourceStatus[]> {
  return apiJson<DiscoverSourceStatus[]>(ADMIN_SOURCES, undefined, 'discover.sources.failed')
}

export function saveDiscoverSources(settings: DiscoverSourceSave): Promise<DiscoverSourceStatus[]> {
  return apiJson<DiscoverSourceStatus[]>(ADMIN_SOURCES, jsonBody('PUT', settings), 'discover.sources.failed')
}

export function startDiscoverRefresh(): Promise<DiscoverRefreshStatus> {
  return apiJson<DiscoverRefreshStatus>(ADMIN_REFRESH, { method: 'POST' }, 'discover.refreshFailed')
}

export function fetchDiscoverRefreshStatus(): Promise<DiscoverRefreshStatus> {
  return apiJson<DiscoverRefreshStatus>(ADMIN_REFRESH, undefined, 'discover.loadFailed')
}

/** One request to a source's own page through its configured path (admins only). */
export function testDiscoverSource(key: DiscoverSourceKey): Promise<DiscoverSourceTest> {
  return apiJson<DiscoverSourceTest>(`${ADMIN_SOURCES}/${key}/test`, { method: 'POST' }, 'discover.sources.test.failed')
}

/** Reads one source's feeds now, without a whole pass (admins only); the answer is the run's status at once. */
export function refreshDiscoverSource(key: DiscoverSourceKey): Promise<DiscoverRefreshStatus> {
  return apiJson<DiscoverRefreshStatus>(`${ADMIN_SOURCES}/${key}/refresh`, { method: 'POST' }, 'discover.refreshFailed')
}
