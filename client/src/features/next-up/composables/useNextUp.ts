import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import type { BookSelectionPayload, NextUpPosition, NextUpState } from '@bookorbit/types'
import { api } from '@/lib/api'
import { createCoalescedFetch, createRequestGeneration } from '@/lib/async'
import { useBookEvents } from '@/features/book/composables/useBookEvents'

const EMPTY_STATE: NextUpState = { collectionId: null, bookIds: [], memberBookIds: [] }

const state = ref<NextUpState>(EMPTY_STATE)
const loaded = ref(false)
let stale = false
let listening = false
const generation = createRequestGeneration()

const loadState = createCoalescedFetch(async (): Promise<void> => {
  const current = generation.current()
  const res = await api('/api/v1/next-up')
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const next: NextUpState = await res.json()
  if (!generation.isCurrent(current)) return
  state.value = next
  loaded.value = true
  stale = false
})

const memberSet = computed(() => new Set(state.value.memberBookIds))

export function resetNextUp(): void {
  generation.invalidate()
  state.value = EMPTY_STATE
  loaded.value = false
  loadState.clear()
}

async function send(path: string, method: string, body: unknown): Promise<void> {
  const res = await api(`/api/v1/next-up${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  generation.invalidate()
  state.value = await res.json()
  loaded.value = true
}

/**
 * The reading queue, shared by every book menu. It loads once on first use; each menu only asks
 * whether a book is queued, so a virtualized grid never fetches per card.
 */
export function useNextUp() {
  const { t } = useI18n()

  /** Loads on first use and again after the server says this reader's books changed, such as a finished book leaving the queue. */
  async function ensureLoaded(): Promise<void> {
    if (loaded.value && !stale) return
    try {
      await loadState()
    } catch {
      // Menus fall back to offering "Add"; the server keeps one entry per work either way.
      return
    }
    // Registered after the await, outside any component, so it outlives the menu that loaded first.
    if (!listening) {
      listening = true
      useBookEvents().onBooksChanged(() => {
        stale = true
      })
    }
  }

  async function refresh(): Promise<void> {
    await loadState()
  }

  function isQueued(bookId: number): boolean {
    return memberSet.value.has(bookId)
  }

  async function add(selection: BookSelectionPayload, position: NextUpPosition = 'end'): Promise<boolean> {
    try {
      await send('/books', 'POST', { ...selection, position })
      toast.success(position === 'next' ? t('book.actions.nextUpPlayNextDone') : t('book.actions.nextUpAdded'))
      return true
    } catch {
      toast.error(t('book.actions.nextUpFailed'))
      return false
    }
  }

  async function remove(bookIds: number[]): Promise<boolean> {
    try {
      await send('/books', 'DELETE', { bookIds })
      toast.success(t('book.actions.nextUpRemoved'))
      return true
    } catch {
      toast.error(t('book.actions.nextUpFailed'))
      return false
    }
  }

  async function reorder(bookIds: number[]): Promise<boolean> {
    try {
      await send('/order', 'PUT', { bookIds })
      return true
    } catch {
      toast.error(t('book.actions.nextUpFailed'))
      return false
    }
  }

  return {
    state: computed(() => state.value),
    loaded: computed(() => loaded.value),
    ensureLoaded,
    refresh,
    isQueued,
    add,
    remove,
    reorder,
  }
}
