import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import type { DiscoverHiddenEntry, DiscoverItem, DiscoverShelfPreferences } from '@bookorbit/types'
import { errorMessage } from '@/lib/api-json'
import { fetchDiscoverPreferences, saveDiscoverHidden } from '../api/discover.api'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'

export type HiddenKind = 'books' | 'authors' | 'lists'

const FIELD = { books: 'hiddenBooks', authors: 'hiddenAuthors', lists: 'hiddenLists' } as const

/** Bumped after every change, so each open Discover view reloads without the hidden books. */
const version = ref(0)

/**
 * "Not interested in this book" and "Hide author": saved on the server, the open Discover views reload, and
 * a toast offers Undo right after. The author key is the name; the server folds it.
 */
export function useDiscoverHidden() {
  const { t } = useI18n()
  const dt = (key: string, params: Record<string, unknown> = {}) => t(`${DISCOVER_MESSAGE_ROOT}.hidden.${key}`, params)

  async function change(kind: HiddenKind, edit: (entries: DiscoverHiddenEntry[]) => DiscoverHiddenEntry[]): Promise<DiscoverShelfPreferences> {
    const stored = await fetchDiscoverPreferences()
    const field = FIELD[kind]
    const saved = await saveDiscoverHidden({ [field]: edit(stored[field]) } as Pick<DiscoverShelfPreferences, typeof field>)
    version.value += 1
    return saved
  }

  async function unhide(kind: HiddenKind, key: string): Promise<void> {
    await change(kind, (entries) => entries.filter((entry) => entry.key !== key))
  }

  async function hide(kind: HiddenKind, key: string, label: string): Promise<void> {
    try {
      const saved = await change(kind, (entries) => [...entries.filter((entry) => entry.key !== key), { key, label, hiddenAt: new Date().toISOString() }])
      const storedKey = saved[FIELD[kind]].at(-1)?.key ?? key
      toast.success(dt({ books: 'bookHidden', authors: 'authorHidden', lists: 'listHidden' }[kind], { label }), {
        action: { label: dt('undo'), onClick: () => void unhide(kind, storedKey).catch((reason: unknown) => toast.error(errorMessage(reason, `${DISCOVER_MESSAGE_ROOT}.hidden.failed`))) },
      })
    } catch (reason) {
      toast.error(errorMessage(reason, `${DISCOVER_MESSAGE_ROOT}.hidden.failed`))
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
