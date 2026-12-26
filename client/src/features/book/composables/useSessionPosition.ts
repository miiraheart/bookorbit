import { ref, type Ref } from 'vue'
import type { ContinueFromSessionResponse, SessionDeletionPreview } from '@bookorbit/types'
import { api } from '@/lib/api'

/** Moves a book to where one of its reading sessions ended, or back when one is deleted. */
export function useSessionPosition(bookIdRef: Ref<number>) {
  const continuingId = ref<number | null>(null)

  /** Null when the server refused or could not be reached. */
  async function request<T>(sessionId: number, action: string, init?: RequestInit): Promise<T | null> {
    try {
      const res = await api(`/api/v1/books/${bookIdRef.value}/sessions/${sessionId}/${action}`, init)
      return res.ok ? ((await res.json()) as T) : null
    } catch {
      return null
    }
  }

  async function continueFrom(sessionId: number): Promise<ContinueFromSessionResponse | null> {
    if (continuingId.value !== null) return null
    continuingId.value = sessionId
    try {
      return await request<ContinueFromSessionResponse>(sessionId, 'continue', { method: 'POST' })
    } finally {
      continuingId.value = null
    }
  }

  function previewDeletion(sessionId: number): Promise<SessionDeletionPreview | null> {
    return request<SessionDeletionPreview>(sessionId, 'deletion')
  }

  function deleteAndRestore(sessionId: number): Promise<ContinueFromSessionResponse | null> {
    return request<ContinueFromSessionResponse>(sessionId, 'delete-and-restore', { method: 'POST' })
  }

  return { continuingId, continueFrom, previewDeletion, deleteAndRestore }
}
