const PUSH_SUBSCRIPTIONS_URL = '/api/v1/push/subscriptions'
const DEFAULT_TITLE = 'BookOrbit'

function sameOriginPath(raw, origin) {
  try {
    const url = new URL(typeof raw === 'string' && raw ? raw : '/', origin)
    return url.origin === origin ? url.pathname + url.search + url.hash : '/'
  } catch {
    return '/'
  }
}

function readPayload(event) {
  try {
    const data = event.data ? event.data.json() : null
    return data && typeof data === 'object' ? data : {}
  } catch {
    return {}
  }
}

function setBadge() {
  const nav = self.navigator
  if (!nav || typeof nav.setAppBadge !== 'function') return Promise.resolve()
  return nav.setAppBadge().catch(() => undefined)
}

self.addEventListener('push', (event) => {
  const data = readPayload(event)
  const title = typeof data.title === 'string' && data.title ? data.title : DEFAULT_TITLE
  const options = {
    body: typeof data.body === 'string' ? data.body : '',
    icon: '/pwa-192x192.png',
    badge: '/pwa-64x64.png',
    data: { url: sameOriginPath(data.url, self.location.origin) },
  }
  if (typeof data.tag === 'string' && data.tag) options.tag = data.tag
  event.waitUntil(Promise.all([self.registration.showNotification(title, options), setBadge()]))
})

async function openApp(path) {
  const origin = self.location.origin
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const existing = windows.find((client) => new URL(client.url).origin === origin)
  if (existing) {
    try {
      const focused = await existing.focus()
      focused.postMessage({ type: 'push:navigate', url: path })
      return
    } catch {
      // Focus can be refused; opening a new window still lands on the right page.
    }
  }
  await self.clients.openWindow(new URL(path, origin).href)
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const path = sameOriginPath(event.notification.data && event.notification.data.url, self.location.origin)
  event.waitUntil(openApp(path))
})

function sendSubscription(method, body) {
  return fetch(PUSH_SUBSCRIPTIONS_URL, {
    method,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function resubscribe(event) {
  const previous = event.oldSubscription
  let next = event.newSubscription
  if (!next) {
    const key = previous && previous.options ? previous.options.applicationServerKey : null
    if (!key) return
    next = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
  }
  await sendSubscription('POST', next.toJSON())
  if (previous && previous.endpoint !== next.endpoint) await sendSubscription('DELETE', { endpoint: previous.endpoint })
}

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(resubscribe(event).catch(() => undefined))
})
