import { expect, type Mock } from 'vitest'
import { applyTimedChange, applyTimedReset, emptyOrderedSettings, type OrderedSettings } from '@bookorbit/types'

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

interface SentChange {
  set?: Record<string, unknown>
  unset?: string[]
  times?: Record<string, number>
}

/**
 * The parts of a save the tests compare: what was set and dropped, and the address without its
 * reset time. The change times every save carries are checked here (one positive whole number of ms
 * for every changed key, and for a reset) and then left out, so the tests stay on what changed.
 */
export function sentChange(path: string, init: RequestInit | undefined) {
  const url = new URL(path, 'http://reader.test')
  if (init?.method === 'DELETE') {
    const changedAt = Number(url.searchParams.get('changedAt'))
    expect(Number.isSafeInteger(changedAt) && changedAt > 0, `a reset of ${url.pathname} carries when it was made`).toBe(true)
  }
  const body = init?.body ? (JSON.parse(String(init.body)) as SentChange) : null
  if (body) {
    const keys = [...Object.keys(body.set ?? {}), ...(body.unset ?? [])].sort()
    expect(Object.keys(body.times ?? {}).sort(), `every changed key of ${url.pathname} carries a time`).toEqual(keys)
    for (const time of Object.values(body.times ?? {})) expect(Number.isSafeInteger(time) && time > 0).toBe(true)
  }
  const { times: _, ...change } = body ?? {}
  return { path: url.pathname, body: body ? change : null }
}

function now(): number {
  return Date.now()
}

/**
 * A server that keeps what it is sent like the real one: per setting the change with the latest
 * time (`applyTimedChange`), a reset at its own time, and a timed save answered with what it kept.
 */
export function fakeReaderServer(apiMock: ApiMock, bookPath: string, start: Partial<FakeReaderServer> = {}): FakeReaderServer {
  const state: FakeReaderServer = { pref: null, defaults: {}, holdReads: null, failReads: false, ...start }
  state.defaults = { ...state.defaults }
  const clocks = new Map<string, OrderedSettings['clock']>()
  const ordered = (id: string, settings: Record<string, unknown> | null | undefined): OrderedSettings => ({
    settings: settings ?? {},
    clock: clocks.get(id) ?? emptyOrderedSettings().clock,
  })

  apiMock.mockImplementation(async (rawPath, init) => {
    const url = new URL(rawPath, 'http://reader.test')
    const path = url.pathname
    const headers = { 'X-Server-Time': String(now()) }
    const group = path.startsWith('/api/v1/reader/defaults/') ? path.split('/').pop()! : null
    const id = group ? `defaults:${group}` : path
    const holds = () => (group ? state.defaults[group] : state.pref)
    const keep = (next: OrderedSettings) => {
      clocks.set(id, next.clock)
      const settings = Object.keys(next.settings).length > 0 ? next.settings : null
      if (group) {
        if (settings) state.defaults[group] = settings
        else delete state.defaults[group]
      } else state.pref = settings
      return settings
    }

    if ((path === bookPath || group) && init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body)) as SentChange
      const keys = [...Object.keys(body.set ?? {}), ...(body.unset ?? [])]
      // As the server does: a time is never kept later than its own now.
      const times = body.times
        ? Object.fromEntries(Object.entries(body.times).map(([key, time]) => [key, Math.min(time, now())]))
        : Object.fromEntries(keys.map((key) => [key, now()]))
      const kept = keep(applyTimedChange(ordered(id, holds()), { set: body.set ?? {}, unset: body.unset ?? [], times }))
      return body.times ? json({ settings: kept }, 200, headers) : json({}, 204, headers)
    }
    if ((path === bookPath || group) && init?.method === 'DELETE') {
      const changedAt = Number(url.searchParams.get('changedAt'))
      const kept = keep(applyTimedReset(ordered(id, holds()), changedAt ? Math.min(changedAt, now()) : now()))
      return changedAt ? json({ settings: kept }, 200, headers) : json({}, 204, headers)
    }
    if (init?.method) return json({}, 204, headers)
    if (state.failReads) throw new TypeError('Failed to fetch')
    const answer = path === bookPath ? { settings: state.pref } : path === '/api/v1/reader/defaults' ? structuredClone(state.defaults) : null
    if (state.holdReads) await state.holdReads
    return answer ? json(answer, 200, headers) : json({}, 404, headers)
  })
  return state
}

export function writes(apiMock: ApiMock) {
  return apiMock.mock.calls
    .filter(([, init]) => init?.method)
    .map(([path, init]) => {
      const { path: address, body } = sentChange(path, init)
      return { path: address, method: init!.method, body }
    })
}
