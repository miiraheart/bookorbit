import { computed, ref, type Ref } from 'vue'
import { toast } from 'vue-sonner'
import type { PlaylistDetail, PlaylistItemSort, PlaylistItemView, UpNextHistoryEntry } from '@bookorbit/types'
import { api } from '@/lib/api'
import { playlistsApi, type PlaylistItemPatch } from '../lib/playlists-api'
import { usePlaylists } from './usePlaylists'
import { usePlaylistText } from '../i18n'

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

function sortKey(item: PlaylistItemView, sort: PlaylistItemSort): string | number {
  const book = item.book
  switch (sort) {
    case 'title':
      return book?.title ?? item.wanted?.title ?? ''
    case 'author':
      return book?.authors[0] ?? item.wanted?.author ?? ''
    case 'series':
      return book?.seriesName ? `${book.seriesName}\u0000${String(book.seriesIndex ?? 0).padStart(6, '0')}` : '￿'
    case 'added':
      return item.addedAt ?? ''
    case 'length':
      return item.durationSeconds ?? Number.MAX_SAFE_INTEGER
    case 'releaseDate':
      return book?.publishedDate ?? '￿'
    case 'progress':
      return -(book?.readingProgress ?? 0)
    default:
      return item.position
  }
}

export function sortItems(items: PlaylistItemView[], sort: PlaylistItemSort): PlaylistItemView[] {
  if (sort === 'manual') return items
  return [...items].sort((a, b) => {
    const left = sortKey(a, sort)
    const right = sortKey(b, sort)
    return typeof left === 'number' && typeof right === 'number' ? left - right : collator.compare(String(left), String(right))
  })
}

/** The route's playlist: a playlist id, or `up-next` for the queue. */
export type PlaylistRouteId = number | 'up-next'

/** One playlist page's data and every change it makes, applied on screen first and rolled back on failure. */
export function usePlaylistDetail(routeId: Ref<PlaylistRouteId>) {
  const pt = usePlaylistText()
  const { refresh: refreshLists } = usePlaylists()

  const playlist = ref<PlaylistDetail | null>(null)
  const items = ref<PlaylistItemView[]>([])
  const loading = ref(true)
  const missing = ref(false)
  const selected = ref<Set<number>>(new Set())
  const requesting = ref<number | null>(null)
  const now = ref<PlaylistItemView | null>(null)
  const history = ref<UpNextHistoryEntry[]>([])

  const isQueue = computed(() => routeId.value === 'up-next')
  /** The playlist's own id once loaded: Up next is a playlist too, so every change goes through the same routes. */
  const id = computed(() => playlist.value?.id ?? (typeof routeId.value === 'number' ? routeId.value : -1))

  const editable = computed(() => playlist.value?.kind === 'manual' || playlist.value?.kind === 'queue')
  const heldBookIds = computed(() => items.value.map((item) => item.bookId).filter((bookId): bookId is number => bookId !== null))

  async function load(quiet = false): Promise<void> {
    if (!quiet) {
      loading.value = true
      playlist.value = null
    }
    try {
      if (isQueue.value) {
        const response = await playlistsApi.upNext()
        playlist.value = response.playlist
        items.value = response.items
        now.value = response.now
        history.value = response.history
      } else {
        const response = await playlistsApi.items(routeId.value as number)
        playlist.value = response.playlist
        items.value = response.items
      }
      missing.value = false
    } catch {
      if (!quiet) missing.value = true
    } finally {
      loading.value = false
    }
  }

  async function changed(): Promise<void> {
    await load(true)
    void refreshLists()
  }

  async function addBook(bookId: number): Promise<void> {
    try {
      const result = await playlistsApi.addBooks(id.value, { bookIds: [bookId] })
      if (result.added === 0) toast.info(pt('picker.nothingNew', { name: playlist.value?.name ?? '' }))
      await changed()
    } catch {
      toast.error(pt('picker.addFailed'))
    }
  }

  async function persistOrder(previous: PlaylistItemView[]): Promise<void> {
    try {
      await playlistsApi.reorderItems(
        id.value,
        items.value.map((item) => item.id!),
      )
    } catch {
      items.value = previous
      toast.error(pt('detail.reorderFailed'))
    }
  }

  async function removeItems(itemIds: number[]): Promise<void> {
    const previous = items.value
    items.value = items.value.filter((item) => item.id === null || !itemIds.includes(item.id))
    try {
      await playlistsApi.removeItems(id.value, { itemIds })
      selected.value = new Set()
      await changed()
    } catch {
      items.value = previous
      toast.error(pt('detail.removeFailed'))
    }
  }

  async function moveItems(itemIds: number[], toPlaylistId: number, copy: boolean, targetName: string): Promise<void> {
    try {
      const result = await playlistsApi.moveItems(id.value, itemIds, toPlaylistId, copy)
      toast.success(pt(copy ? 'detail.copied' : 'detail.moved', { count: result.added, name: targetName }))
      selected.value = new Set()
      await changed()
    } catch {
      toast.error(pt('detail.moveFailed'))
    }
  }

  async function updateItem(itemId: number, patch: PlaylistItemPatch): Promise<void> {
    const previous = items.value
    items.value = items.value.map((item) => (item.id === itemId ? { ...item, ...patch } : item))
    try {
      await playlistsApi.updateItem(id.value, itemId, patch)
    } catch {
      items.value = previous
      toast.error(pt('detail.saveFailed'))
    }
  }

  /** Files a request for a wanted row and links it, so the row fills itself when the book lands. Never automatic. */
  async function requestWanted(item: PlaylistItemView): Promise<void> {
    if (!item.id || !item.wanted || requesting.value !== null) return
    requesting.value = item.id
    try {
      const isbn =
        item.wanted.isbn?.length === 13 ? { isbn13: item.wanted.isbn } : item.wanted.isbn?.length === 10 ? { isbn10: item.wanted.isbn } : {}
      const res = await api('/api/v1/book-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mediaKind: 'ebook', title: item.wanted.title, authors: item.wanted.author ? [item.wanted.author] : [], ...isbn }),
      })
      const body = (await res.json().catch(() => null)) as { request?: { id?: number }; message?: string } | null
      const requestId = body?.request?.id
      if (!res.ok || typeof requestId !== 'number') throw new Error(body?.message ?? `HTTP ${res.status}`)
      await playlistsApi.updateItem(id.value, item.id, { requestId })
      toast.success(pt('detail.requestSent', { title: item.wanted.title }))
      await changed()
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : pt('detail.requestFailed'))
    } finally {
      requesting.value = null
    }
  }

  function toggleSelected(itemId: number | null): void {
    if (itemId === null) return
    const next = new Set(selected.value)
    if (next.has(itemId)) next.delete(itemId)
    else next.add(itemId)
    selected.value = next
  }

  async function undoFinished(bookId: number): Promise<void> {
    try {
      const response = await playlistsApi.upNextUndo(bookId)
      items.value = response.items
      history.value = response.history
      void refreshLists()
    } catch {
      toast.error(pt('upNext.undoFailed'))
    }
  }

  return {
    playlist,
    isQueue,
    now,
    history,
    undoFinished,
    items,
    loading,
    missing,
    selected,
    requesting,
    editable,
    heldBookIds,
    load,
    changed,
    addBook,
    persistOrder,
    removeItems,
    moveItems,
    updateItem,
    requestWanted,
    toggleSelected,
  }
}
