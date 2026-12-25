import type { Mock } from 'vitest'

export type ApiMock = Mock<(path: string, init?: RequestInit) => Promise<unknown>>

export function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return { ok: status >= 200 && status < 300, status, headers: new Headers(headers), json: async () => data }
}

export interface FakeReaderServer {
  pref: Record<string, unknown> | null
  defaults: Record<string, Record<string, unknown>>
  /** While set, every read waits for it, then answers with what the server held when the read was made. */
  holdReads: Promise<void> | null
  /** Reads fail as if the server could not be reached. Writes still go through. */
  failReads: boolean
}

/** A server that keeps what it is sent, like the real one: PATCH drops `unset` and merges `set`, DELETE clears. */
export function fakeReaderServer(apiMock: ApiMock, bookPath: string, start: Partial<FakeReaderServer> = {}): FakeReaderServer {
  const state: FakeReaderServer = { pref: null, defaults: {}, holdReads: null, failReads: false, ...start }
  state.defaults = { ...state.defaults }
  apiMock.mockImplementation(async (path, init) => {
    const body = init?.body ? (JSON.parse(String(init.body)) as { set?: Record<string, unknown>; unset?: string[] }) : {}
    const set = body.set ?? {}
    const group = path.startsWith('/api/v1/reader/defaults/') ? path.split('/').pop()! : null
    if (path === bookPath && init?.method === 'PATCH') {
      const kept = Object.fromEntries(Object.entries(state.pref ?? {}).filter(([key]) => !body.unset?.includes(key)))
      state.pref = { ...kept, ...set }
    }
    if (path === bookPath && init?.method === 'DELETE') state.pref = null
    if (group && init?.method === 'PATCH') state.defaults[group] = { ...state.defaults[group], ...set }
    if (group && init?.method === 'DELETE') delete state.defaults[group]
    if (init?.method) return json({})
    if (state.failReads) throw new TypeError('Failed to fetch')
    const answer = path === bookPath ? { settings: state.pref } : path === '/api/v1/reader/defaults' ? structuredClone(state.defaults) : null
    if (state.holdReads) await state.holdReads
    return answer ? json(answer) : json({}, 404)
  })
  return state
}

export function writes(apiMock: ApiMock) {
  return apiMock.mock.calls
    .filter(([, init]) => init?.method)
    .map(([path, init]) => ({ path, method: init!.method, body: init!.body ? JSON.parse(String(init!.body)) : null }))
}
