import { ref } from 'vue'
import type { PushDeliveryResult, PushVapidPublicKeyResponse, SendTestPushRequest } from '@bookorbit/types'
import { api } from '@/lib/api'
import {
  currentPushSubscription,
  deleteSubscription,
  detectPushSupport,
  getPushRegistration,
  saveSubscription,
  subscriptionUsesKey,
  urlBase64ToUint8Array,
  type PushSupport,
} from '../lib/push-device'

export type EnablePushOutcome = 'enabled' | 'denied' | 'no-worker' | 'failed'
export type TestPushOutcome = { kind: 'sent'; result: PushDeliveryResult } | { kind: 'disabled' } | { kind: 'failed' }

function readPermission(): NotificationPermission {
  return typeof Notification === 'undefined' ? 'default' : Notification.permission
}

async function fetchPublicKey(): Promise<string | null> {
  const res = await api('/api/v1/push/vapid-public-key')
  if (!res.ok) return null
  const data = (await res.json()) as PushVapidPublicKeyResponse
  return data.publicKey || null
}

/** Push on this one device: whether it can, whether it is on, and the switch itself. */
export function usePushNotifications() {
  const support = ref<PushSupport>(detectPushSupport())
  const permission = ref<NotificationPermission>(readPermission())
  const enabled = ref(false)
  const busy = ref(false)

  async function refresh(): Promise<void> {
    support.value = detectPushSupport()
    permission.value = readPermission()
    if (support.value !== 'supported') {
      enabled.value = false
      return
    }
    enabled.value = permission.value === 'granted' && (await currentPushSubscription().catch(() => null)) !== null
  }

  /**
   * Must run straight from the tap: the permission prompt is asked for before the first await,
   * because iOS only shows it while the user gesture is still current.
   */
  async function enable(): Promise<EnablePushOutcome> {
    const asked = readPermission() === 'granted' ? Promise.resolve<NotificationPermission>('granted') : Notification.requestPermission()
    busy.value = true
    try {
      permission.value = await asked
      if (permission.value !== 'granted') return 'denied'
      const registration = await getPushRegistration()
      if (!registration) return 'no-worker'
      const publicKey = await fetchPublicKey()
      if (!publicKey) return 'failed'
      let subscription = await registration.pushManager.getSubscription()
      if (subscription && !subscriptionUsesKey(subscription, publicKey)) {
        await subscription.unsubscribe()
        subscription = null
      }
      const created = !subscription
      subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) })
      if (!(await saveSubscription(subscription))) {
        if (created) await subscription.unsubscribe()
        return 'failed'
      }
      enabled.value = true
      return 'enabled'
    } catch {
      return 'failed'
    } finally {
      busy.value = false
    }
  }

  async function disable(): Promise<boolean> {
    busy.value = true
    try {
      const subscription = await currentPushSubscription()
      if (subscription) {
        if (!(await deleteSubscription(subscription.endpoint))) return false
        await subscription.unsubscribe()
      }
      enabled.value = false
      return true
    } catch {
      return false
    } finally {
      busy.value = false
    }
  }

  async function sendTest(text: SendTestPushRequest): Promise<TestPushOutcome> {
    try {
      const res = await api('/api/v1/push/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(text) })
      if (res.status === 503) return { kind: 'disabled' }
      if (!res.ok) return { kind: 'failed' }
      return { kind: 'sent', result: (await res.json()) as PushDeliveryResult }
    } catch {
      return { kind: 'failed' }
    }
  }

  return { support, permission, enabled, busy, refresh, enable, disable, sendTest }
}
