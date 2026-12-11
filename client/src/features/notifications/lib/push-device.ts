import type { SavePushSubscriptionRequest } from '@bookorbit/types'
import { api } from '@/lib/api'

const SUBSCRIPTIONS_URL = '/api/v1/push/subscriptions'
const DETACH_TIMEOUT_MS = 3000

/**
 * `ios-install`: iPhone and iPad deliver web push only to the app opened from the Home Screen, and
 * Safari hides the push API until then, so this has to be told apart from a browser without push.
 */
export type PushSupport = 'supported' | 'ios-install' | 'insecure' | 'unsupported'

interface PushEnvironment {
  window: Window & typeof globalThis
  navigator: Navigator & { standalone?: boolean }
}

function currentEnvironment(): PushEnvironment {
  return { window, navigator }
}

/** iPadOS reports itself as a Mac, so a touch screen is what gives it away. */
export function isIosDevice(nav: Navigator): boolean {
  return /iPad|iPhone|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1)
}

export function isInstalledApp(env: PushEnvironment = currentEnvironment()): boolean {
  return env.navigator.standalone === true || env.window.matchMedia?.('(display-mode: standalone)').matches === true
}

export function detectPushSupport(env: PushEnvironment = currentEnvironment()): PushSupport {
  if (isIosDevice(env.navigator) && !isInstalledApp(env)) return 'ios-install'
  if (!env.window.isSecureContext) return 'insecure'
  if (!('serviceWorker' in env.navigator) || !('PushManager' in env.window) || !('Notification' in env.window)) return 'unsupported'
  return 'supported'
}

/** Undefined while no worker controls the page, which is always the case in the dev server. */
export async function getPushRegistration(): Promise<ServiceWorkerRegistration | undefined> {
  if (!('serviceWorker' in navigator)) return undefined
  const registration = await navigator.serviceWorker.getRegistration()
  return registration?.pushManager ? registration : undefined
}

export async function currentPushSubscription(): Promise<PushSubscription | null> {
  const registration = await getPushRegistration()
  return registration ? registration.pushManager.getSubscription() : null
}

export function urlBase64ToUint8Array(value: string): Uint8Array<ArrayBuffer> {
  const base64 = (value + '='.repeat((4 - (value.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64)
  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}

/** True when the subscription was made with the given public key; a regenerated key needs a new one. */
export function subscriptionUsesKey(subscription: PushSubscription, publicKey: string): boolean {
  const current = subscription.options?.applicationServerKey
  if (!current) return false
  const expected = urlBase64ToUint8Array(publicKey)
  const actual = new Uint8Array(current)
  return actual.length === expected.length && actual.every((byte, index) => byte === expected[index])
}

export async function saveSubscription(subscription: PushSubscription): Promise<boolean> {
  const json = subscription.toJSON()
  const body: SavePushSubscriptionRequest = {
    endpoint: json.endpoint ?? subscription.endpoint,
    expirationTime: json.expirationTime ?? null,
    keys: { p256dh: json.keys?.['p256dh'] ?? '', auth: json.keys?.['auth'] ?? '' },
  }
  const res = await api(SUBSCRIPTIONS_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  return res.ok
}

export async function deleteSubscription(endpoint: string): Promise<boolean> {
  const res = await api(SUBSCRIPTIONS_URL, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint }) })
  return res.ok
}

/**
 * Re-sends this device's subscription after sign-in. The server upserts by endpoint, so this is
 * harmless when nothing changed and restores delivery when the server lost or expired the row.
 */
export async function resyncPushSubscription(): Promise<void> {
  try {
    if (detectPushSupport() !== 'supported' || Notification.permission !== 'granted') return
    const subscription = await currentPushSubscription()
    if (subscription) await saveSubscription(subscription)
  } catch {
    return
  }
}

/**
 * Sign-out stops this device from receiving the account's alerts: the server row goes first,
 * while the session still exists, then the browser subscription. Bounded, and never throws, so
 * signing out cannot hang or fail on it.
 */
export async function detachPushDevice(timeoutMs = DETACH_TIMEOUT_MS): Promise<void> {
  const detach = async () => {
    const subscription = await currentPushSubscription()
    if (!subscription) return
    await deleteSubscription(subscription.endpoint).catch(() => false)
    await subscription.unsubscribe()
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs)
  })
  try {
    await Promise.race([detach(), timeout])
  } catch {
    return
  } finally {
    clearTimeout(timer)
  }
}

/** True for a path on this site, never for `//host` or a backslash trick that leaves it. */
export function isSameOriginPath(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/\\')
}

/**
 * A tapped notification focuses an open window and asks it to show the notification's page, so
 * the app moves there without a reload. Returns the cleanup.
 */
export function listenForPushNavigation(navigate: (path: string) => void): () => void {
  if (!('serviceWorker' in navigator)) return () => undefined
  const handler = (event: MessageEvent) => {
    const data = event.data as { type?: unknown; url?: unknown } | null
    if (data?.type === 'push:navigate' && isSameOriginPath(data.url)) navigate(data.url)
  }
  navigator.serviceWorker.addEventListener('message', handler)
  return () => navigator.serviceWorker.removeEventListener('message', handler)
}
