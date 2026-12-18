import type { DiscoverOverview, DiscoverTabPage } from '@bookorbit/types'

const STORAGE_KEY = 'bookorbit.discover.pages.v2'
const OLD_STORAGE_KEYS = ['bookorbit.discover.pages.v1']
const KEPT_PAGES = 4

interface Stored {
  /** Whose answers these are: a page carries her hidden books and personal shelves, never shown to someone else. */
  userId: number | null
  overview: DiscoverOverview | null
  pages: [string, DiscoverTabPage][]
}

const empty = (userId: number | null): Stored => ({ userId, overview: null, pages: [] })

function read(): Stored {
  try {
    for (const key of OLD_STORAGE_KEYS) localStorage.removeItem(key)
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? (JSON.parse(raw) as Partial<Stored>) : null
    return {
      userId: typeof parsed?.userId === 'number' ? parsed.userId : null,
      overview: parsed?.overview ?? null,
      pages: Array.isArray(parsed?.pages) ? parsed.pages : [],
    }
  } catch {
    return empty(null)
  }
}

let stored: Stored | null = null

function state(): Stored {
  stored ??= read()
  return stored
}

/** The kept answers when they are this user's; another user's are dropped first. */
function owned(userId: number): Stored {
  if (state().userId !== userId) stored = empty(userId)
  return state()
}

function write(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state()))
  } catch {
    stored = { ...state(), pages: state().pages.slice(-1) }
  }
}

export const pageKey = (tab: string, lang: string) => `${tab}|${lang}`

/**
 * The last Discover answers this browser saw for the signed-in user, so the page paints at once and then
 * updates: the overview, and the few tabs opened last. Kept in the browser only, dropped at sign-out and
 * whenever another user signs in; a private window starts empty.
 */
export const discoverPageCache = {
  overview: (userId: number): DiscoverOverview | null => (state().userId === userId ? state().overview : null),
  page: (userId: number, key: string): DiscoverTabPage | null =>
    state().userId === userId ? (state().pages.find(([kept]) => kept === key)?.[1] ?? null) : null,
  saveOverview(userId: number, overview: DiscoverOverview): void {
    owned(userId).overview = overview
    write()
  },
  savePage(userId: number, key: string, page: DiscoverTabPage): void {
    const mine = owned(userId)
    mine.pages = [...mine.pages.filter(([kept]) => kept !== key), [key, page] as [string, DiscoverTabPage]].slice(-KEPT_PAGES)
    write()
  },
  clear(): void {
    stored = empty(null)
    try {
      localStorage.removeItem(STORAGE_KEY)
    } catch {
      return
    }
  },
}
