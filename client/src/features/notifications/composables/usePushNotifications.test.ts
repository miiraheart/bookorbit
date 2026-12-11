import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const apiMock = vi.hoisted(() => vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>())
vi.mock('@/lib/api', () => ({ api: apiMock }))

import { usePushNotifications } from './usePushNotifications'

const PUBLIC_KEY = 'AQID'

function jsonResponse(status: number, body: unknown = {}): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response
}

function fakeSubscription(key = PUBLIC_KEY, endpoint = 'https://fcm.googleapis.com/fcm/send/abc') {
  const bytes = Uint8Array.from(atob(key), (c) => c.charCodeAt(0))
  return {
    endpoint,
    options: { applicationServerKey: bytes.buffer },
    toJSON: () => ({ endpoint, expirationTime: null, keys: { p256dh: 'BKey', auth: 'authKey' } }),
    unsubscribe: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
  }
}

let existing: ReturnType<typeof fakeSubscription> | null
let created: ReturnType<typeof fakeSubscription>
type FakeSubscription = ReturnType<typeof fakeSubscription>
let pushManager: {
  getSubscription: ReturnType<typeof vi.fn<() => Promise<FakeSubscription | null>>>
  subscribe: ReturnType<typeof vi.fn<(options: PushSubscriptionOptionsInit) => Promise<FakeSubscription>>>
}
let requestPermission: ReturnType<typeof vi.fn<() => Promise<NotificationPermission>>>
const notification = { permission: 'default' as NotificationPermission, requestPermission: (() => undefined) as unknown }

function routeApi() {
  apiMock.mockImplementation(async (input, init) => {
    if (input === '/api/v1/push/vapid-public-key') return jsonResponse(200, { publicKey: PUBLIC_KEY })
    if (input === '/api/v1/push/subscriptions') return jsonResponse(204)
    if (input === '/api/v1/push/test' && init?.method === 'POST') return jsonResponse(200, { devices: 2, sent: 1, failed: 0, expired: 1 })
    return jsonResponse(404)
  })
}

beforeEach(() => {
  apiMock.mockReset()
  routeApi()
  existing = null
  created = fakeSubscription()
  pushManager = {
    getSubscription: vi.fn<() => Promise<FakeSubscription | null>>(async () => existing),
    subscribe: vi.fn<(options: PushSubscriptionOptionsInit) => Promise<FakeSubscription>>(async () => created),
  }
  requestPermission = vi.fn<() => Promise<NotificationPermission>>(async () => {
    notification.permission = 'granted'
    return 'granted'
  })
  notification.permission = 'default'
  notification.requestPermission = requestPermission
  vi.stubGlobal('Notification', notification)
  vi.stubGlobal('PushManager', class {})
  vi.stubGlobal('isSecureContext', true)
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { getRegistration: vi.fn<() => Promise<unknown>>(async () => ({ pushManager })) },
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'serviceWorker')
})

describe('usePushNotifications', () => {
  it('asks for permission synchronously, inside the tap, before any network call', () => {
    const push = usePushNotifications()

    void push.enable()

    expect(requestPermission).toHaveBeenCalledTimes(1)
    expect(apiMock).not.toHaveBeenCalled()
  })

  it('subscribes with the server public key and registers the subscription', async () => {
    const push = usePushNotifications()

    await expect(push.enable()).resolves.toBe('enabled')

    expect(pushManager.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: expect.any(Uint8Array) })
    expect([...(pushManager.subscribe.mock.calls[0]![0].applicationServerKey as Uint8Array)]).toEqual([1, 2, 3])
    const post = apiMock.mock.calls.find(([url, init]) => url === '/api/v1/push/subscriptions' && init?.method === 'POST')
    expect(JSON.parse(String(post![1]!.body))).toEqual({
      endpoint: created.endpoint,
      expirationTime: null,
      keys: { p256dh: 'BKey', auth: 'authKey' },
    })
    expect(push.enabled.value).toBe(true)
  })

  it('stays off when permission is refused', async () => {
    requestPermission.mockResolvedValue('denied')
    const push = usePushNotifications()

    await expect(push.enable()).resolves.toBe('denied')

    expect(pushManager.subscribe).not.toHaveBeenCalled()
    expect(push.permission.value).toBe('denied')
    expect(push.enabled.value).toBe(false)
  })

  it('replaces a subscription made with an old server key', async () => {
    existing = fakeSubscription('BAUG', 'https://fcm.googleapis.com/fcm/send/old')
    const push = usePushNotifications()

    await push.enable()

    expect(existing.unsubscribe).toHaveBeenCalled()
    expect(pushManager.subscribe).toHaveBeenCalled()
  })

  it('drops a fresh subscription the server refused, so the switch does not lie', async () => {
    apiMock.mockImplementation(async (input) =>
      input === '/api/v1/push/vapid-public-key' ? jsonResponse(200, { publicKey: PUBLIC_KEY }) : jsonResponse(400),
    )
    const push = usePushNotifications()

    await expect(push.enable()).resolves.toBe('failed')

    expect(created.unsubscribe).toHaveBeenCalled()
    expect(push.enabled.value).toBe(false)
  })

  it('reports a missing worker instead of hanging', async () => {
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration: vi.fn<() => Promise<unknown>>(async () => undefined) } })
    const push = usePushNotifications()

    await expect(push.enable()).resolves.toBe('no-worker')
  })

  it('turns off by deleting the server row, then unsubscribing', async () => {
    existing = fakeSubscription()
    const push = usePushNotifications()

    await expect(push.disable()).resolves.toBe(true)

    expect(apiMock).toHaveBeenCalledWith('/api/v1/push/subscriptions', expect.objectContaining({ method: 'DELETE', body: JSON.stringify({ endpoint: existing.endpoint }) }))
    expect(existing.unsubscribe).toHaveBeenCalled()
    expect(push.enabled.value).toBe(false)
  })

  it('keeps the device subscribed when the server delete fails', async () => {
    existing = fakeSubscription()
    apiMock.mockResolvedValue(jsonResponse(500))
    const push = usePushNotifications()

    await expect(push.disable()).resolves.toBe(false)
    expect(existing.unsubscribe).not.toHaveBeenCalled()
  })

  it('shows the switch on only with permission and a live subscription', async () => {
    const push = usePushNotifications()
    existing = fakeSubscription()
    await push.refresh()
    expect(push.enabled.value).toBe(false)

    notification.permission = 'granted'
    await push.refresh()
    expect(push.enabled.value).toBe(true)
  })

  it('sends the localized test text and returns the delivery counts', async () => {
    const push = usePushNotifications()

    const outcome = await push.sendTest({ title: 'Essai', body: 'Ça marche' })

    expect(outcome).toEqual({ kind: 'sent', result: { devices: 2, sent: 1, failed: 0, expired: 1 } })
    expect(apiMock).toHaveBeenCalledWith('/api/v1/push/test', expect.objectContaining({ body: JSON.stringify({ title: 'Essai', body: 'Ça marche' }) }))
  })

  it('tells a server with sending disabled apart from a failure', async () => {
    const push = usePushNotifications()
    apiMock.mockResolvedValueOnce(jsonResponse(503))
    await expect(push.sendTest({})).resolves.toEqual({ kind: 'disabled' })
    apiMock.mockResolvedValueOnce(jsonResponse(500))
    await expect(push.sendTest({})).resolves.toEqual({ kind: 'failed' })
  })
})
