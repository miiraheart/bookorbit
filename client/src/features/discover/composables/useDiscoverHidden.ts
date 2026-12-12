import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import type { DiscoverHiddenEntry, DiscoverItem, DiscoverShelfPreferences } from '@bookorbit/types'
import { ApiError, errorMessage } from '@/lib/api-json'
import { fetchDiscoverPreferences, saveDiscoverHidden } from '../api/discover.api'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'

export type HiddenKind = 'books' | 'authors' | 'lists'

const FIELD = { books: 'hiddenBooks', authors: 'hiddenAuthors', lists: 'hiddenLists' } as const

/** Bumped after every change, so each open Discover view reloads without the hidden books. */
const version = ref(0)

/** How long a hide may take before it counts as failed. */
const SAVE_TIMEOUT_MS = 8_000
const TIMEOUT = 'discover-hide-timeout'

function withinTime<T>(work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(TIMEOUT)), SAVE_TIMEOUT_MS)
    work.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

/**
 * "Not interested in this book" and "Hide author": saved on the server, the open Discover views reload, and
 * a toast offers Undo right after. The author key is the name; the server folds it.
 */
export function useDiscoverHidden() {
  const { t } = useI18n()
  const dt = (key: string, params: Record<string, unknown> = {}) => t(`${DISCOVER_MESSAGE_ROOT}.hidden.${key}`, params)

  /**
   * Reads the stored choices, saves the edit and checks the answer kept it; only then do the open views reload
   * without the book. No answer within a few seconds counts as a failure, so nothing ever looks hidden unsaved.
   */
  async function change(
    kind: HiddenKind,
    edit: (entries: DiscoverHiddenEntry[]) => DiscoverHiddenEntry[],
    expected: (saved: DiscoverHiddenEntry[]) => boolean,
  ): Promise<DiscoverShelfPreferences> {
    const field = FIELD[kind]
    const saved = await withinTime(
      fetchDiscoverPreferences().then((stored) => saveDiscoverHidden({ [field]: edit(stored[field]) } as Pick<DiscoverShelfPreferences, typeof field>)),
    )
    if (!Array.isArray(saved?.[field]) || !expected(saved[field])) throw new Error(dt('notStored'))
    version.value += 1
    return saved
  }

  function failure(reason: unknown): string {
    if (reason instanceof Error && reason.message === TIMEOUT) return dt('noAnswer')
    const status = reason instanceof ApiError ? ` (HTTP ${reason.status})` : ''
    return `${errorMessage(reason, `${DISCOVER_MESSAGE_ROOT}.hidden.failed`)}${status}`
  }

  async function unhide(kind: HiddenKind, key: string): Promise<void> {
    await change(
      kind,
      (entries) => entries.filter((entry) => entry.key !== key),
      (saved) => !saved.some((entry) => entry.key === key),
    )
  }

  async function hide(kind: HiddenKind, key: string, label: string): Promise<void> {
    try {
      const saved = await change(
        kind,
        (entries) => [...entries.filter((entry) => entry.key !== key), { key, label, hiddenAt: new Date().toISOString() }],
        (stored) => stored.some((entry) => entry.label === label || entry.key === key),
      )
      const storedKey = saved[FIELD[kind]].at(-1)?.key ?? key
      toast.success(dt({ books: 'bookHidden', authors: 'authorHidden', lists: 'listHidden' }[kind], { label }), {
        action: { label: dt('undo'), onClick: () => void unhide(kind, storedKey).catch((reason: unknown) => toast.error(failure(reason))) },
      })
    } catch (reason) {
      toast.error(failure(reason))
    }
  }

  return {
    version,
    hideBook: (item: Pick<DiscoverItem, 'key' | 'title'>) => hide('books', item.key, item.title),
    hideAuthor: (name: string) => hide('authors', name, name),
    hideList: (id: string, title: string) => hide('lists', id, title),
    unhide,
  }
}
