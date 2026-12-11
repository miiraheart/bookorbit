import type {
  AnkiNotePayload,
  AnkiSyncedRequest,
  SavedLemma,
  SaveWordRequest,
  UpdateWordRequest,
  Word,
  WordAiAnswer,
  WordAiRequest,
  WordAppInfo,
  WordConjugation,
  WordExportScope,
  WordListQuery,
  WordListResponse,
  WordLookupRequest,
  WordLookupResult,
  WordProviderStatus,
  WordSession,
} from '@bookorbit/types'
import { api } from '@/lib/api'

const BASE = '/api/v1/words'

export class WordsApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    message: string,
  ) {
    super(message)
    this.name = 'WordsApiError'
  }
}

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await api(`${BASE}${path}`, init)
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string | string[]; errorCode?: string }
    const message = Array.isArray(body.message) ? body.message.join(', ') : (body.message ?? `HTTP ${res.status}`)
    throw new WordsApiError(res.status, body.errorCode ?? null, message)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

function send<T>(path: string, method: string, body?: unknown): Promise<T> {
  return json<T>(path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
}

function query(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== '') search.set(key, String(value))
  const text = search.toString()
  return text ? `?${text}` : ''
}

export const wordsApi = {
  info: () => json<WordAppInfo & { provider: WordProviderStatus }>('/info'),
  lookup: (request: WordLookupRequest) => send<WordLookupResult>('/lookup', 'POST', request),
  conjugation: (infinitive: string) => json<WordConjugation>(`/conjugation/${encodeURIComponent(infinitive)}`),
  ai: (request: WordAiRequest) => send<WordAiAnswer>('/ai', 'POST', request),
  save: (request: SaveWordRequest) => send<Word>('', 'POST', request),
  update: (id: number, request: UpdateWordRequest) => send<Word>(`/${id}`, 'PATCH', request),
  remove: (id: number) => send<void>(`/${id}`, 'DELETE'),
  removeOccurrence: (id: number) => send<void>(`/occurrences/${id}`, 'DELETE'),
  list: (q: WordListQuery) => json<WordListResponse>(query({ ...q })),
  get: (id: number) => json<Word>(`/${id}`),
  lemmas: (bookId: number) => json<SavedLemma[]>(`/lemmas${query({ bookId })}`),
  sessions: () => json<WordSession[]>('/sessions'),
  activeSession: () => json<{ session: WordSession | null }>('/sessions/active'),
  startSession: (title?: string) => send<WordSession>('/sessions', 'POST', { title }),
  updateSession: (id: number, patch: { title?: string; end?: boolean }) => send<WordSession>(`/sessions/${id}`, 'PATCH', patch),
  ankiNotes: (ids: number[]) => json<AnkiNotePayload[]>(`/anki/notes${query({ ids: ids.join(',') })}`),
  ankiSynced: (request: AnkiSyncedRequest) => send<void>('/anki/synced', 'POST', request),
  /** The bytes behind an API path, with the reader's credentials. */
  async blob(path: string): Promise<Blob | null> {
    const res = await api(path)
    return res.ok ? res.blob() : null
  },
  clipPath: (bookId: number, fileId: number, fragment: string) => `${BASE}/clip${query({ bookId, fileId, fragment })}`,
  exportPath: (format: 'apkg' | 'csv', scope: WordExportScope, id?: number, deck?: string) => `${BASE}/export.${format}${query({ scope, id, deck })}`,
}
