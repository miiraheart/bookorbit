import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const apiMock = vi.hoisted(() => vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>())
vi.mock('@/lib/api', () => ({ api: apiMock }))

import {
  detachPushDevice,
  detectPushSupport,
  isSameOriginPath,
  listenForPushNavigation,
  resyncPushSubscription,
  subscriptionUsesKey,
  urlBase64ToUint8Array,
} from './push-device'

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15'

function env(options: { ua?: string; platform?: string; touch?: number; standalone?: boolean; displayStandalone?: boolean; secure?: boolean; push?: boolean }) {
  const win = {
    isSecureContext: options.secure ?? true,
    matchMedia: () => ({ matches: options.displayStandalone ?? false }),
    ...(options.push === false ? {} : { PushManager: class {}, Notification: class {} }),
  }
  const nav = {
    userAgent: options.ua ?? MAC,
    platform: options.platform ?? 'MacIntel',
    maxTouchPoints: options.touch ?? 0,
    standalone: options.standalone,
    ...(options.push === false ? {} : { serviceWorker: {} }),
  }
  return { window: win, navigator: nav } as never
}

function fakeSubscription(endpoint = 'https://web.push.apple.com/abc') {
  return {
    endpoint,
    options: { applicationServerKey: null },
    toJSON: () => ({ endpoint, expirationTime: null, keys: { p256dh: 'BKey', auth: 'authKey' } }),
    unsubscribe: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
  }
}

function installWorker(subscription: ReturnType<typeof fakeSubscription> | null) {
  const registration = { pushManager: { getSubscription: vi.fn<() => Promise<unknown>>().mockResolvedValue(subscription) } }
  const listeners = new Map<string, (event: MessageEvent) => void>()
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      getRegistration: vi.fn<() => Promise<unknown>>().mockResolvedValue(registration),
      addEventListener: (type: string, fn: (event: MessageEvent) => void) => listeners.set(type, fn),
      removeEventListener: (type: string) => listeners.delete(type),
    },
  })
  return { registration, listeners }
}

describe('detectPushSupport', () => {
  it('reports a desktop browser with the push API as supported', () => {
    expect(detectPushSupport(env({}))).toBe('supported')
  })

  it('asks iPhone Safari to install to the Home Screen first, even though it lacks the push API there', () => {
    expect(detectPushSupport(env({ ua: IPHONE, push: false }))).toBe('ios-install')
  })

  it('recognises an iPad that reports itself as a Mac', () => {
    expect(detectPushSupport(env({ ua: MAC, touch: 5, push: false }))).toBe('ios-install')
  })

  it('treats the Home Screen app as installed, through either signal', () => {
    expect(detectPushSupport(env({ ua: IPHONE, standalone: true }))).toBe('supported')
    expect(detectPushSupport(env({ ua: IPHONE, displayStandalone: true }))).toBe('supported')
  })

  it('needs https before anything else', () => {
    expect(detectPushSupport(env({ secure: false }))).toBe('insecure')
  })

  it('reports a browser without the push API as unsupported', () => {
    expect(detectPushSupport(env({ push: false }))).toBe('unsupported')
  })
})

describe('keys', () => {
  it('decodes a base64url VAPID key', () => {
    expect([...urlBase64ToUint8Array('AQID_-8')]).toEqual([1, 2, 3, 255, 239])
  })

  it('tells whether a subscription was made with the current key', () => {
    const subscription = { options: { applicationServerKey: urlBase64ToUint8Array('AQID').buffer } } as unknown as PushSubscription
    expect(subscriptionUsesKey(subscription, 'AQID')).toBe(true)
    expect(subscriptionUsesKey(subscription, 'AQIE')).toBe(false)
  })
})

describe('isSameOriginPath', () => {
  it.each(['/', '/books/1?tab=info', '/requests#top'])('accepts %s', (value) => {
    expect(isSameOriginPath(value)).toBe(true)
  })

  it.each(['//evil.example/x', '/\\evil.example', 'https://evil.example/', 'javascript:alert(1)', '', 42, null])('refuses %s', (value) => {
    expect(isSameOriginPath(value)).toBe(false)
  })
})

describe('device lifecycle', () => {
  beforeEach(() => {
    apiMock.mockReset()
    apiMock.mockResolvedValue({ ok: true } as Response)
    vi.stubGlobal('isSecureContext', true)
    vi.stubGlobal('PushManager', class {})
    vi.stubGlobal('Notification', { permission: 'granted' })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    Reflect.deleteProperty(navigator, 'serviceWorker')
  })

  it('re-sends the stored subscription on launch so a server that lost it gets it back', async () => {
    installWorker(fakeSubscription())

    await resyncPushSubscription()

    expect(apiMock).toHaveBeenCalledWith('/api/v1/push/subscriptions', expect.objectContaining({ method: 'POST' }))
    const body = JSON.parse(String(apiMock.mock.calls[0]![1]!.body))
    expect(body).toEqual({ endpoint: 'https://web.push.apple.com/abc', expirationTime: null, keys: { p256dh: 'BKey', auth: 'authKey' } })
  })

  it('sends nothing on launch when this device never subscribed', async () => {
    installWorker(null)
    await resyncPushSubscription()
    expect(apiMock).not.toHaveBeenCalled()
  })

  it('sends nothing on launch without notification permission', async () => {
    vi.stubGlobal('Notification', { permission: 'default' })
    installWorker(fakeSubscription())
    await resyncPushSubscription()
    expect(apiMock).not.toHaveBeenCalled()
  })

  it('detaches on sign-out: server row first, then the browser subscription', async () => {
    const subscription = fakeSubscription()
    installWorker(subscription)
    const order: string[] = []
    apiMock.mockImplementation(async () => {
      order.push('delete')
      return { ok: true } as Response
    })
    subscription.unsubscribe.mockImplementation(async () => {
      order.push('unsubscribe')
      return true
    })

    await detachPushDevice()

    expect(apiMock).toHaveBeenCalledWith('/api/v1/push/subscriptions', expect.objectContaining({ method: 'DELETE', body: JSON.stringify({ endpoint: subscription.endpoint }) }))
    expect(order).toEqual(['delete', 'unsubscribe'])
  })

  it('still unsubscribes the browser when the server cannot be reached', async () => {
    const subscription = fakeSubscription()
    installWorker(subscription)
    apiMock.mockRejectedValue(new TypeError('offline'))

    await expect(detachPushDevice()).resolves.toBeUndefined()
    expect(subscription.unsubscribe).toHaveBeenCalled()
  })

  it('never holds sign-out longer than its timeout', async () => {
    vi.useFakeTimers()
    installWorker(fakeSubscription())
    apiMock.mockReturnValue(new Promise(() => undefined))

    const done = detachPushDevice(50)
    await vi.advanceTimersByTimeAsync(60)

    await expect(done).resolves.toBeUndefined()
    vi.useRealTimers()
  })

  it('does nothing without a worker', async () => {
    await expect(detachPushDevice()).resolves.toBeUndefined()
    expect(apiMock).not.toHaveBeenCalled()
  })

  it('routes a tapped notification to its page, and only to a page on this site', () => {
    const { listeners } = installWorker(null)
    const navigate = vi.fn<(path: string) => void>()
    const stop = listenForPushNavigation(navigate)
    const handler = listeners.get('message')!

    handler({ data: { type: 'push:navigate', url: '/books/7' } } as MessageEvent)
    handler({ data: { type: 'push:navigate', url: '//evil.example' } } as MessageEvent)
    handler({ data: { type: 'other', url: '/x' } } as MessageEvent)

    expect(navigate.mock.calls).toEqual([['/books/7']])
    stop()
    expect(listeners.has('message')).toBe(false)
  })
})
