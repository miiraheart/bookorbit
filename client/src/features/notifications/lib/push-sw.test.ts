import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const source = readFileSync(resolve(process.cwd(), 'public/push-sw.js'), 'utf8')
const ORIGIN = 'https://books.example.org'

type Handler = (event: Record<string, unknown>) => void

function loadWorker() {
  const handlers = new Map<string, Handler>()
  const focused = { postMessage: vi.fn<(message: unknown) => void>() }
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, handler: Handler) => handlers.set(type, handler),
    navigator: { setAppBadge: vi.fn<() => Promise<void>>().mockResolvedValue(undefined) },
    registration: {
      showNotification: vi.fn<(title: string, options: Record<string, unknown>) => Promise<void>>().mockResolvedValue(undefined),
      pushManager: { subscribe: vi.fn<(options: unknown) => Promise<unknown>>() },
    },
    clients: {
      matchAll: vi.fn<() => Promise<unknown[]>>().mockResolvedValue([]),
      openWindow: vi.fn<(url: string) => Promise<unknown>>().mockResolvedValue(null),
    },
  }
  const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>().mockResolvedValue({ ok: true } as Response)
  new Function('self', 'fetch', source)(self, fetchMock)
  return { handlers, self, fetchMock, focused }
}

async function dispatch(handlers: Map<string, Handler>, type: string, event: Record<string, unknown>) {
  let pending: Promise<unknown> = Promise.resolve()
  handlers.get(type)!({ ...event, waitUntil: (promise: Promise<unknown>) => (pending = promise) })
  await pending
}

function pushEvent(payload: unknown) {
  return { data: { json: () => payload } }
}

let worker: ReturnType<typeof loadWorker>

beforeEach(() => {
  worker = loadWorker()
})

describe('push-sw.js', () => {
  it('shows the notification with its tag and sets the app badge', async () => {
    await dispatch(worker.handlers, 'push', pushEvent({ title: 'Book ready', body: 'Dune', url: '/books/7', tag: 'notification-7' }))

    expect(worker.self.registration.showNotification).toHaveBeenCalledWith('Book ready', expect.objectContaining({ body: 'Dune', tag: 'notification-7', data: { url: '/books/7' } }))
    expect(worker.self.navigator.setAppBadge).toHaveBeenCalled()
  })

  it.each(['https://evil.example/phish', '//evil.example/x', 'javascript:alert(1)'])('never keeps an off-site url (%s)', async (url) => {
    await dispatch(worker.handlers, 'push', pushEvent({ title: 'x', body: '', url, tag: 't' }))

    const options = worker.self.registration.showNotification.mock.calls[0]![1]
    expect(options['data']).toEqual({ url: '/' })
  })

  it('still shows something for an unreadable payload', async () => {
    await dispatch(worker.handlers, 'push', {
      data: {
        json: () => {
          throw new SyntaxError('bad')
        },
      },
    })

    expect(worker.self.registration.showNotification).toHaveBeenCalledWith('BookOrbit', expect.objectContaining({ body: '', data: { url: '/' } }))
  })

  it('focuses an open window and asks it to show the page', async () => {
    const client = { url: `${ORIGIN}/dashboard`, focus: vi.fn<() => Promise<unknown>>().mockResolvedValue(worker.focused) }
    worker.self.clients.matchAll.mockResolvedValue([client])
    const close = vi.fn<() => void>()

    await dispatch(worker.handlers, 'notificationclick', { notification: { close, data: { url: '/books/7' } } })

    expect(close).toHaveBeenCalled()
    expect(worker.focused.postMessage).toHaveBeenCalledWith({ type: 'push:navigate', url: '/books/7' })
    expect(worker.self.clients.openWindow).not.toHaveBeenCalled()
  })

  it('opens the app on this site when no window is open, never another site', async () => {
    await dispatch(worker.handlers, 'notificationclick', { notification: { close: vi.fn<() => void>(), data: { url: 'https://evil.example/x' } } })

    expect(worker.self.clients.openWindow).toHaveBeenCalledWith(`${ORIGIN}/`)
  })

  it('registers the replacement subscription and removes the old one', async () => {
    const next = { endpoint: 'https://fcm.googleapis.com/new', toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/new', keys: { p256dh: 'p', auth: 'a' } }) }

    await dispatch(worker.handlers, 'pushsubscriptionchange', { oldSubscription: { endpoint: 'https://fcm.googleapis.com/old' }, newSubscription: next })

    expect(worker.fetchMock.mock.calls.map(([url, init]) => [url, init.method, init.body])).toEqual([
      ['/api/v1/push/subscriptions', 'POST', JSON.stringify(next.toJSON())],
      ['/api/v1/push/subscriptions', 'DELETE', JSON.stringify({ endpoint: 'https://fcm.googleapis.com/old' })],
    ])
  })

  it('subscribes again with the old key when the browser gives no replacement', async () => {
    const key = new Uint8Array([1, 2, 3]).buffer
    const next = { endpoint: 'https://fcm.googleapis.com/new', toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/new' }) }
    worker.self.registration.pushManager.subscribe.mockResolvedValue(next)

    await dispatch(worker.handlers, 'pushsubscriptionchange', { oldSubscription: { endpoint: 'https://fcm.googleapis.com/old', options: { applicationServerKey: key } } })

    expect(worker.self.registration.pushManager.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: key })
    expect(worker.fetchMock).toHaveBeenCalledTimes(2)
  })

  it('swallows a failed resubscribe; the app re-registers on its next launch', async () => {
    worker.fetchMock.mockRejectedValue(new TypeError('offline'))
    const next = { endpoint: 'https://fcm.googleapis.com/new', toJSON: () => ({}) }

    await expect(dispatch(worker.handlers, 'pushsubscriptionchange', { oldSubscription: null, newSubscription: next })).resolves.toBeUndefined()
  })
})
