import { computed, ref } from 'vue'
import type { PlaylistBookIndex, PlaylistSummary } from '@bookorbit/types'
import { createCoalescedFetch, createRequestGeneration } from '@/lib/async'
import { installPlaylistMessages } from '../i18n'
import { playlistsApi } from '../lib/playlists-api'

installPlaylistMessages()

const playlists = ref<PlaylistSummary[]>([])
const loaded = ref(false)
const listGeneration = createRequestGeneration()

const bookIndex = ref<PlaylistBookIndex>({ playlists: [], books: {} })
const indexLoaded = ref(false)
const indexGeneration = createRequestGeneration()

const loadList = createCoalescedFetch(async (): Promise<void> => {
  const generation = listGeneration.current()
  const next = await playlistsApi.list()
  if (!listGeneration.isCurrent(generation)) return
  playlists.value = Array.isArray(next) ? next : []
  loaded.value = true
})

const loadIndex = createCoalescedFetch(async (): Promise<void> => {
  const generation = indexGeneration.current()
  const next = await playlistsApi.bookIndex()
  if (!indexGeneration.isCurrent(generation)) return
  bookIndex.value = { playlists: next?.playlists ?? [], books: next?.books ?? {} }
  indexLoaded.value = true
})

const playlistNames = computed(() => new Map(bookIndex.value.playlists.map((playlist) => [playlist.id, playlist.name])))

export function resetPlaylists(): void {
  listGeneration.invalidate()
  indexGeneration.invalidate()
  playlists.value = []
  loaded.value = false
  bookIndex.value = { playlists: [], books: {} }
  indexLoaded.value = false
  loadList.clear()
  loadIndex.clear()
}

/**
 * The signed-in reader's playlists and which of them hold each book. Both load once and are shared by
 * every page, card and menu; any change made through this app refreshes them.
 */
export function usePlaylists() {
  async function ensureLoaded(): Promise<void> {
    if (!loaded.value) await loadList().catch(() => undefined)
  }

  async function ensureIndex(): Promise<void> {
    if (!indexLoaded.value) await loadIndex().catch(() => undefined)
  }

  /** Re-reads both after a change; a failure keeps what was shown. */
  async function refresh(): Promise<void> {
    listGeneration.invalidate()
    indexGeneration.invalidate()
    await Promise.all([loadList().catch(() => undefined), loadIndex().catch(() => undefined)])
  }

  /** The names of the manual playlists holding a book, in the reader's order. */
  function playlistNamesFor(bookId: number): string[] {
    const ids = bookIndex.value.books[bookId] ?? []
    return ids.map((id) => playlistNames.value.get(id)).filter((name): name is string => !!name)
  }

  const manualPlaylists = computed(() => playlists.value.filter((playlist) => playlist.kind === 'manual' && !playlist.archived))
  /** Every playlist for the sidebar, pinned ones first so a short cap still shows them. */
  const sidebarEntities = computed(() =>
    playlists.value
      .filter((playlist) => !playlist.archived)
      .map((playlist) => ({
        id: playlist.id,
        name: playlist.name,
        icon: null,
        displayOrder: playlist.displayOrder,
        bookCount: playlist.itemCount,
        pinned: playlist.pinnedSidebar,
      }))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.displayOrder - b.displayOrder),
  )
  const homePlaylists = computed(() =>
    playlists.value
      .filter((playlist) => playlist.pinnedHome && !playlist.archived)
      .sort((a, b) => a.pinOrder - b.pinOrder || a.displayOrder - b.displayOrder),
  )

  async function reorder(ids: number[]): Promise<void> {
    const byId = new Map(playlists.value.map((playlist) => [playlist.id, playlist]))
    playlists.value = ids.map((id, index) => ({ ...byId.get(id)!, displayOrder: index })).filter((playlist) => playlist.id !== undefined)
    await playlistsApi.reorder(ids)
  }

  return {
    playlists,
    loaded,
    bookIndex,
    manualPlaylists,
    sidebarEntities,
    homePlaylists,
    ensureLoaded,
    ensureIndex,
    refresh,
    reorder,
    playlistNamesFor,
  }
}
