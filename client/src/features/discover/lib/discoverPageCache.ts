import type { DiscoverOverview, DiscoverTabPage } from '@bookorbit/types'

const STORAGE_KEY = 'bookorbit.discover.pages.v1'
const KEPT_PAGES = 4

interface Stored {
  overview: DiscoverOverview | null
  pages: [string, DiscoverTabPage][]
}

function read(): Stored {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? (JSON.parse(raw) as Partial<Stored>) : null
    return { overview: parsed?.overview ?? null, pages: Array.isArray(parsed?.pages) ? parsed.pages : [] }
  } catch {
    return { overview: null, pages: [] }
  }
}

let stored: Stored | null = null

function state(): Stored {
  stored ??= read()
  return stored
}

function write(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state()))
  } catch {
    stored = { overview: state().overview, pages: state().pages.slice(-1) }
  }
}

export const pageKey = (tab: string, lang: string) => `${tab}|${lang}`

/**
 * The last Discover answers this browser saw, so the page paints at once and then updates: the overview, and
 * the few tabs opened last. Kept in the browser only; a private window starts empty.
 */
export const discoverPageCache = {
  overview: (): DiscoverOverview | null => state().overview,
  page: (key: string): DiscoverTabPage | null => state().pages.find(([kept]) => kept === key)?.[1] ?? null,
  saveOverview(overview: DiscoverOverview): void {
    state().overview = overview
    write()
  },
  savePage(key: string, page: DiscoverTabPage): void {
    const rest = state().pages.filter(([kept]) => kept !== key)
    state().pages = [...rest, [key, page] as [string, DiscoverTabPage]].slice(-KEPT_PAGES)
    write()
  },
  clear(): void {
    stored = { overview: null, pages: [] }
    try {
      localStorage.removeItem(STORAGE_KEY)
    } catch {
      return
    }
  },
}
