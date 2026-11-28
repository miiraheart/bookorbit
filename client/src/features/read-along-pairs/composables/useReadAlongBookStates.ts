import { computed, onMounted, onUnmounted, shallowRef } from 'vue'
import { Permission, type ReadAlongBookState, type ReadAlongBookStatesResponse } from '@bookorbit/types'

import { usePermissions } from '@/features/auth/composables/usePermissions'
import { fetchReadAlongBookStates, onReadAlongPairWrite } from '../api/read-along-pairs.api'
import { installReadAlongMarksMessages } from '../i18n'

export const READ_ALONG_BOOK_STATES_REFRESH_MS = 5 * 60 * 1000

const EMPTY: ReadAlongBookStatesResponse = { states: {}, both: [], pairWith: {} }

const snapshot = shallowRef<ReadAlongBookStatesResponse>(EMPTY)
const both = computed(() => new Set(snapshot.value.both))
let loadedAt = 0
let inFlight: Promise<void> | null = null
let again = false
let users = 0
let timer: ReturnType<typeof setInterval> | null = null

async function fetchOnce(): Promise<void> {
  do {
    again = false
    try {
      const loaded = await fetchReadAlongBookStates()
      snapshot.value = { states: loaded.states ?? {}, both: loaded.both ?? [], pairWith: loaded.pairWith ?? {} }
    } catch {
      // A failed read keeps the marks already shown; the next interval tries again.
    }
    loadedAt = Date.now()
  } while (again)
}

/** One request for every card on the page; a request asked for during one makes it run again. */
export function refreshReadAlongBookStates(): Promise<void> {
  if (inFlight) {
    again = true
    return inFlight
  }
  inFlight = fetchOnce().finally(() => {
    inFlight = null
  })
  return inFlight
}

installReadAlongMarksMessages()

onReadAlongPairWrite(() => {
  if (loadedAt > 0) void refreshReadAlongBookStates()
})

/** Test helper: forget what was loaded. */
export function resetReadAlongBookStates(): void {
  snapshot.value = EMPTY
  loadedAt = 0
  inFlight = null
  again = false
  users = 0
  if (timer) clearInterval(timer)
  timer = null
}

/**
 * The read-along state of each book, shared by every card and fetched once. It needs the
 * read-along permission; without it every book simply has no state.
 */
export function useReadAlongBookStates() {
  const { hasPermission, isDemoRestrictedAccount } = usePermissions()
  const enabled = computed(() => hasPermission(Permission.LibraryGenerateReadAloud) && !isDemoRestrictedAccount.value)

  onMounted(() => {
    if (!enabled.value) return
    users += 1
    if (!inFlight && Date.now() - loadedAt >= READ_ALONG_BOOK_STATES_REFRESH_MS) void refreshReadAlongBookStates()
    timer ??= setInterval(() => void refreshReadAlongBookStates(), READ_ALONG_BOOK_STATES_REFRESH_MS)
  })

  onUnmounted(() => {
    if (!enabled.value || users === 0) return
    users -= 1
    if (users === 0 && timer) {
      clearInterval(timer)
      timer = null
    }
  })

  return {
    enabled,
    stateOf: (bookId: number): ReadAlongBookState | null => (enabled.value ? (snapshot.value.states[bookId] ?? null) : null),
    hasCounterpart: (bookId: number): boolean => enabled.value && both.value.has(bookId),
    pairTarget: (bookId: number): number | null => (enabled.value ? (snapshot.value.pairWith[bookId] ?? null) : null),
  }
}
