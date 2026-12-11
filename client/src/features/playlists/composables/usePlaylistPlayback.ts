import { ref } from 'vue'
import type { Router } from 'vue-router'
import { toast } from 'vue-sonner'
import type { PlaylistItemView } from '@bookorbit/types'
import { api } from '@/lib/api'
import { playlistText } from '../i18n'
import { fileFor, readerLocation } from '../lib/playlist-open'

const STORAGE_KEY = 'bookorbit:playlist-playback'

type Session = {
  playlistId: number
  name: string
  /** The books still to play, in order, the current one first. */
  queue: Array<{ bookId: number; title: string; fileId: number; format: string | null }>
}

function readSession(): Session | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as Session) : null
  } catch {
    return null
  }
}

function writeSession(session: Session | null): void {
  try {
    if (session) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session))
    else sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    // A private window without storage still plays; it only forgets the session on reload.
  }
}

const session = ref<Session | null>(readSession())

function setSession(next: Session | null): void {
  session.value = next
  writeSession(next)
}

/**
 * "Play all": plays a playlist's audiobooks one after the other. The session lives in this tab, so the
 * player can move to the next book on its own when one ends, and a reload keeps the place.
 */
export function usePlaylistPlayback() {
  /** Starts at the first unfinished row with audio. Rows with only an ebook are skipped, and the toast says how many. */
  function playAll(router: Router, playlist: { id: number; name: string }, items: PlaylistItemView[]): boolean {
    const rows = items.filter((item) => item.book && !item.finished)
    const playable = rows.flatMap((item) => {
      const file = fileFor(item.book!, 'audiobook')
      return file ? [{ bookId: item.book!.id, title: item.book!.title ?? '', fileId: file.id, format: file.format }] : []
    })
    const skipped = rows.length - playable.length
    if (playable.length === 0) {
      toast.info(playlistText('play.nothingToPlay'))
      return false
    }
    if (skipped > 0) toast.info(playlistText('play.skippedEbooks', { count: skipped }))
    setSession({ playlistId: playlist.id, name: playlist.name, queue: playable })
    const first = playable[0]!
    void router.push(readerLocation(first.bookId, { id: first.fileId, format: first.format, role: 'content', sizeBytes: null }))
    return true
  }

  function stop(): void {
    setSession(null)
  }

  /**
   * Called by a reader when a book reaches its end. Inside a Play all session the player moves on to
   * the next book; otherwise the Up next queue is offered.
   */
  async function onBookEnded(router: Router, bookId: number): Promise<void> {
    const current = session.value
    if (current && current.queue[0]?.bookId === bookId) {
      const rest = current.queue.slice(1)
      if (rest.length === 0) {
        setSession(null)
        toast.success(playlistText('play.finished', { name: current.name }))
        return
      }
      setSession({ ...current, queue: rest })
      const next = rest[0]!
      toast.info(playlistText('play.nowPlaying', { title: next.title, name: current.name }))
      void router.push(readerLocation(next.bookId, { id: next.fileId, format: next.format, role: 'content', sizeBytes: null }))
      return
    }
    await offerUpNext(router, bookId)
  }

  async function offerUpNext(router: Router, finishedBookId: number): Promise<void> {
    try {
      const res = await api('/api/v1/next-up')
      if (!res.ok) return
      const state = (await res.json()) as { bookIds: number[] }
      const nextId = state.bookIds.find((id) => id !== finishedBookId)
      if (nextId === undefined) return
      const detail = await api(`/api/v1/books/${nextId}`)
      const title = detail.ok ? (((await detail.json()) as { title?: string | null }).title ?? '') : ''
      toast(playlistText('upNext.offer', { title }), {
        duration: 15_000,
        action: { label: playlistText('upNext.open'), onClick: () => void router.push({ name: 'book-detail', params: { bookId: nextId } }) },
      })
    } catch {
      // The offer is a convenience; finishing a book never fails because of it.
    }
  }

  return { session, playAll, stop, onBookEnded }
}
