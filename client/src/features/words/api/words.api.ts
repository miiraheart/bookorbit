import type {
  SavedLemma,
  SaveWordRequest,
  UpdateWordRequest,
  Word,
  WordAiAnswer,
  WordAiRequest,
  WordBook,
  WordExportScope,
  WordListQuery,
  WordListResponse,
  WordLookupRequest,
  WordLookupResult,
  WordSession,
  WordsInfo,
} from '@bookorbit/types'
import { api } from '@/lib/api'

const BASE = '/api/v1/words'

export type AnkiPackageTarget = { ids: number[] } | { scope: WordExportScope; id?: number; page: number }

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

async function failure(res: Response): Promise<WordsApiError> {
  const body = (await res.json().catch(() => ({}))) as { message?: string | string[]; errorCode?: string }
  const message = Array.isArray(body.message) ? body.message.join(', ') : (body.message ?? `HTTP ${res.status}`)
  return new WordsApiError(res.status, body.errorCode ?? null, message)
}

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await api(`${BASE}${path}`, init)
  if (!res.ok) throw await failure(res)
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
  info: () => json<WordsInfo>('/info'),
  lookup: (request: WordLookupRequest) => send<WordLookupResult>('/lookup', 'POST', request),
  ai: (request: WordAiRequest) => send<WordAiAnswer>('/ai', 'POST', request),
  save: (request: SaveWordRequest) => send<Word>('', 'POST', request),
  update: (id: number, request: UpdateWordRequest) => send<Word>(`/${id}`, 'PATCH', request),
  remove: (id: number) => send<void>(`/${id}`, 'DELETE'),
  books: () => json<WordBook[]>('/books'),
  sessions: () => json<WordSession[]>('/sessions'),
  session: (id: number) => json<WordSession>(`/sessions/${id}`),
  list: (q: WordListQuery) => json<WordListResponse>(query({ ...q })),
  lemmas: (bookId: number) => json<SavedLemma[]>(`/lemmas${query({ bookId })}`),
  activeSession: () => json<{ session: WordSession | null }>('/sessions/active'),
  startSession: (title?: string) => send<WordSession>('/sessions', 'POST', { title }),
  updateSession: (id: number, patch: { title?: string; end?: boolean }) => send<WordSession>(`/sessions/${id}`, 'PATCH', patch),
  /** The bytes behind an API path, with the reader's credentials. */
  async blob(path: string): Promise<Blob | null> {
    const res = await api(path)
    return res.ok ? res.blob() : null
  },
  clipPath: (bookId: number, fileId: number, fragment: string) => `${BASE}/clip${query({ bookId, fileId, fragment })}`,
  csvPath: (scope: WordExportScope, id?: number) => `${BASE}/export.csv${query({ scope, id })}`,
  apkgPath: (scope: WordExportScope, id?: number, deck?: string) => `${BASE}/export.apkg${query({ scope, id, deck })}`,
  /** One package for AnkiConnect: the named words, or a page of a scope with the page after it. */
  async ankiPackage(target: AnkiPackageTarget, deck: string): Promise<{ apkg: Blob; notes: number; nextPage: number | null }> {
    const params = 'ids' in target ? { ids: target.ids.join(','), deck } : { scope: target.scope, id: target.id, page: target.page, deck }
    const res = await api(`${BASE}/anki/package${query(params)}`)
    if (!res.ok) throw await failure(res)
    const next = res.headers.get('X-Next-Page')
    return { apkg: await res.blob(), notes: Number(res.headers.get('X-Notes') ?? 0), nextPage: next ? Number(next) : null }
  },
}
