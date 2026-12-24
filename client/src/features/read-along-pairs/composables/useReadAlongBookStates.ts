import { computed, onMounted, onUnmounted, shallowRef, watch, type WatchStopHandle } from 'vue'
import { Permission, type ReadAlongBookState, type ReadAlongBookStatesResponse } from '@bookorbit/types'

import { usePermissions } from '@/features/auth/composables/usePermissions'
import { fetchReadAlongBookStates, onReadAlongFileChange, onReadAlongPairWrite } from '../api/read-along-pairs.api'
import { installReadAlongMarksMessages } from '../i18n'

export const READ_ALONG_BOOK_STATES_REFRESH_MS = 5 * 60 * 1000

const EMPTY: ReadAlongBookStatesResponse = { states: {}, both: [], pairWith: {} }

const snapshot = shallowRef<ReadAlongBookStatesResponse>(EMPTY)
/** Whose states the snapshot holds: another account signing in in the same tab never sees them. */
const loadedFor = shallowRef<number | null>(null)
/** The account of the last page that asked; a fetch answered after it changed is dropped. */
const viewer = shallowRef<number | null>(null)
/** The account the request on its way was made for. */
let requestedFor: number | null = null
const both = computed(() => new Set(snapshot.value.both))
let loadedAt = 0
let inFlight: Promise<void> | null = null
let again = false
let users = 0
let timer: ReturnType<typeof setInterval> | null = null

async function fetchOnce(): Promise<void> {
  do {
    again = false
    const userId = viewer.value
    requestedFor = userId
    try {
      const loaded = await fetchReadAlongBookStates()
      if (userId !== viewer.value) {
        again = true
        continue
      }
      snapshot.value = { states: loaded.states ?? {}, both: loaded.both ?? [], pairWith: loaded.pairWith ?? {} }
      loadedFor.value = userId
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

function refreshIfLoaded(): void {
  if (loadedAt > 0) void refreshReadAlongBookStates()
}

onReadAlongPairWrite(refreshIfLoaded)
onReadAlongFileChange(refreshIfLoaded)

/** Test helper: forget what was loaded. */
export function resetReadAlongBookStates(): void {
  snapshot.value = EMPTY
  loadedFor.value = null
  viewer.value = null
  requestedFor = null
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
  const { hasPermission, isDemoRestrictedAccount, userId } = usePermissions()
  const me = computed(() => userId?.value ?? null)
  const enabled = computed(() => hasPermission(Permission.LibraryGenerateReadAloud) && !isDemoRestrictedAccount.value)
  const mine = computed(() => (enabled.value && loadedFor.value === me.value ? snapshot.value : EMPTY))
  const mineBoth = computed(() => (mine.value === snapshot.value ? both.value : new Set<number>()))

  // The right can be given or taken while the page is open: polling follows it, and a page only
  // ever releases the share it took.
  let holding = false
  function hold(): void {
    if (holding) return
    holding = true
    users += 1
    viewer.value = me.value
    const stale = loadedFor.value !== me.value || Date.now() - loadedAt >= READ_ALONG_BOOK_STATES_REFRESH_MS
    if (stale && (!inFlight || requestedFor !== me.value)) void refreshReadAlongBookStates()
    timer ??= setInterval(() => void refreshReadAlongBookStates(), READ_ALONG_BOOK_STATES_REFRESH_MS)
  }
  function release(): void {
    if (!holding) return
    holding = false
    users -= 1
    if (users === 0 && timer) {
      clearInterval(timer)
      timer = null
    }
  }

  let stopFollowing: WatchStopHandle | null = null
  onMounted(() => {
    stopFollowing = watch(enabled, (on) => (on ? hold() : release()), { immediate: true })
  })

  onUnmounted(() => {
    stopFollowing?.()
    release()
  })

  return {
    enabled,
    stateOf: (bookId: number): ReadAlongBookState | null => mine.value.states[bookId] ?? null,
    hasCounterpart: (bookId: number): boolean => mineBoth.value.has(bookId),
    pairTarget: (bookId: number): number | null => mine.value.pairWith[bookId] ?? null,
  }
}
