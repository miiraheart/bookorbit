import { ref, type Ref } from 'vue'
import type { ContinueFromSessionResponse } from '@bookorbit/types'
import { api } from '@/lib/api'

/** Moves a book to where one of its reading sessions ended. */
export function useSessionPosition(bookIdRef: Ref<number>) {
  const continuingId = ref<number | null>(null)

  /** Null when the book was not moved. */
  async function continueFrom(sessionId: number): Promise<ContinueFromSessionResponse | null> {
    if (continuingId.value !== null) return null
    continuingId.value = sessionId
    try {
      const res = await api(`/api/v1/books/${bookIdRef.value}/sessions/${sessionId}/continue`, { method: 'POST' })
      return res.ok ? ((await res.json()) as ContinueFromSessionResponse) : null
    } catch {
      return null
    } finally {
      continuingId.value = null
    }
  }

  return { continuingId, continueFrom }
}
