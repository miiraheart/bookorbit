import type {
  BookLevelsWordList,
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
  DiscoverSourceSave,
  DiscoverSourceStatus,
  DiscoverLevelImportResult,
  DiscoverLevelSettings,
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
/** Saves only her "French at my level" settings. */
export function saveDiscoverLevels(levels: DiscoverLevelSettings): Promise<DiscoverShelfPreferences> {
  return apiJson<DiscoverShelfPreferences>(`${BASE}/preferences`, jsonBody('PUT', { levels }), 'discover.levels.failed')
}

/** Imports the measuring script's file of reading levels (admin). */
export function importDiscoverLevels(file: unknown): Promise<DiscoverLevelImportResult> {
  return apiJson<DiscoverLevelImportResult>('/api/v1/admin/discover/levels', jsonBody('POST', file), 'discover.levels.importFailed')
}

/** The French word list the reading levels are measured with, and its last import run (admin). */
export function fetchBookLevelsWordList(): Promise<BookLevelsWordList> {
  return apiJson<BookLevelsWordList>('/api/v1/admin/book-levels/word-list', undefined, 'discover.levels.wordList.loadFailed')
}

/** Asks for the word list import from the configured file, which runs on the Jobs page (admin). */
export function importBookLevelsWordList(): Promise<BookLevelsWordList> {
  return apiJson<BookLevelsWordList>('/api/v1/admin/book-levels/word-list/import', { method: 'POST' }, 'discover.levels.wordList.askImportFailed')
}

/** Asks for a measure of the books with the imported list, which runs on the Jobs page (admin). */
export function measureBookLevels(): Promise<BookLevelsWordList> {
  return apiJson<BookLevelsWordList>('/api/v1/admin/book-levels/measure', { method: 'POST' }, 'discover.levels.wordList.askMeasureFailed')
}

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
