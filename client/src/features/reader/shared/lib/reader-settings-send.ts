import { api } from '@/lib/api'
import type { PatchOp, SaveOp } from './reader-settings-queue'
import { learnServerTime } from './server-clock'

const MAX_RETRY_AFTER_MS = 10 * 60_000

/** `kept` is what the server holds after a timed change, when it says so. */
export type SendResult = { kind: 'saved'; kept?: Record<string, unknown> | null } | { kind: 'rejected' } | { kind: 'retry'; afterMs: number | null }

function retryAfterMs(res: Response): number | null {
  const header = res.headers?.get?.('Retry-After')
  if (!header) return null
  const seconds = Number(header)
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now()
  return Number.isFinite(ms) ? Math.min(Math.max(ms, 0), MAX_RETRY_AFTER_MS) : null
}

/** When each changed key was changed: the server keeps per key the change with the latest time. */
export function changeTimes(op: PatchOp): Record<string, number> {
  const keys = [...Object.keys(op.set), ...(op.unset ?? [])]
  return Object.fromEntries(keys.map((key) => [key, op.keyAt?.[key] ?? op.at]))
}

// The defaults address takes no `unset`, so it is only sent when there is something to drop.
function patchBody(op: PatchOp) {
  const changed = op.unset && op.unset.length > 0 ? { set: op.set, unset: op.unset } : { set: op.set }
  return { ...changed, times: changeTimes(op), ...(op.create?.length ? { createOnly: op.create } : {}) }
}

// The time each attempt leaves, after any token refresh: it measures the server clock, and for times
// stamped on this device's clock it tells the server how far that clock is off.
function attempt(op: SaveOp) {
  const leftAt = { value: Date.now() }
  const headersAtSend = (): Record<string, string> => {
    leftAt.value = Date.now()
    return op.serverClock ? {} : { 'X-Sent-At': String(leftAt.value) }
  }
  return { leftAt, headersAtSend }
}

async function keptSettings(res: Response): Promise<Record<string, unknown> | null | undefined> {
  try {
    const body: unknown = await res.json()
    const settings = typeof body === 'object' && body !== null && 'settings' in body ? body.settings : undefined
    return settings === null || (typeof settings === 'object' && settings !== undefined) ? (settings as Record<string, unknown> | null) : undefined
  } catch {
    return undefined
  }
}

// Sends only what changed.
//
// These used to PUT the whole object. PUT replaces the stored row, so a write from here threw
// away every field another client had set since this page loaded: the iOS reader owns the look
// fields and keeps the layout fields on the device, and a full snapshot from this tab silently
// reverted whatever it had just changed. PATCH merges field by field on the server, so two
// clients editing different fields no longer race over the whole row.
export async function sendSaveOp(path: string, op: SaveOp, keepalive: boolean, signal: AbortSignal): Promise<SendResult> {
  let res: Response
  const { leftAt, headersAtSend } = attempt(op)
  try {
    res =
      op.kind === 'patch'
        ? await api(path, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(patchBody(op)),
            keepalive,
            signal,
            headersAtSend,
          })
        : await api(`${path}?changedAt=${op.at}`, { method: 'DELETE', keepalive, signal, headersAtSend })
  } catch {
    return { kind: 'retry', afterMs: null }
  }
  learnServerTime(res, leftAt.value, Date.now())
  if (res.ok) return { kind: 'saved', kept: await keptSettings(res) }
  if (res.ok || (op.kind === 'delete' && res.status === 404)) return { kind: 'saved' }
  if (res.status >= 500 || res.status === 408 || res.status === 429) return { kind: 'retry', afterMs: retryAfterMs(res) }
  return { kind: 'rejected' }
}
