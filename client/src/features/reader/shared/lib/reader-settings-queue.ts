import type { ReaderSettingsStorage } from './reader-settings-storage'

/** `unset` lists keys to drop on the server; a key is never in both `set` and `unset`. `at` is when it was last changed. */
export type PatchOp = { kind: 'patch'; set: Record<string, unknown>; unset?: string[]; at: number }
export type SaveOp = PatchOp | { kind: 'delete'; at: number }

/** What is waiting for one server address: the request on its way, if any, then the changes after it. */
export interface StoredQueue {
  inFlight: SaveOp | null
  queue: SaveOp[]
}

/** A change still unsent after this long is dropped: by then another device has likely saved something newer. */
export const STALE_AFTER_MS = 24 * 60 * 60 * 1000

/** One patch with the effect of `older` then `newer`: the newer word on a key wins, whether it sets or drops it. */
export function mergePatches(older: PatchOp, newer: PatchOp): PatchOp {
  const newerUnset = newer.unset ?? []
  const set = { ...older.set }
  for (const key of newerUnset) delete set[key]
  Object.assign(set, newer.set)
  const unset = [...new Set([...(older.unset ?? []), ...newerUnset])].filter((key) => !Object.hasOwn(newer.set, key))
  return unset.length > 0 ? { kind: 'patch', set, unset, at: newer.at } : { kind: 'patch', set, at: newer.at }
}

/** Adds a change after the others, folded into the last one when that is a patch too. */
export function enqueue(queue: SaveOp[], op: SaveOp): SaveOp[] {
  const last = queue.at(-1)
  if (op.kind === 'delete') return [op]
  if (last?.kind === 'patch') return [...queue.slice(0, -1), mergePatches(last, op)]
  return [...queue, op]
}

/** Puts an op that could not be sent back in front, under any newer change to the same fields. */
export function requeue(queue: SaveOp[], op: SaveOp): SaveOp[] {
  const [next, ...rest] = queue
  if (op.kind === 'delete' || !next) return [op, ...queue]
  if (next.kind === 'delete') return queue
  return [mergePatches(op, next), ...rest]
}

function isSaveOp(value: unknown): value is SaveOp {
  if (typeof value !== 'object' || value === null) return false
  const op = value as { kind?: unknown; at?: unknown; set?: unknown }
  if (typeof op.at !== 'number') return false
  return op.kind === 'delete' || (op.kind === 'patch' && typeof op.set === 'object' && op.set !== null)
}

export function readQueue(storage: ReaderSettingsStorage, key: string, now = Date.now()): StoredQueue {
  const raw = storage.read<Partial<StoredQueue>>(key)
  const fresh = (op: unknown): op is SaveOp => isSaveOp(op) && now - op.at <= STALE_AFTER_MS
  const queue = Array.isArray(raw?.queue) ? raw.queue.filter(fresh) : []
  return { inFlight: fresh(raw?.inFlight) ? raw.inFlight : null, queue }
}

/** False when the device storage refused the write. */
export function writeQueue(storage: ReaderSettingsStorage, key: string, value: StoredQueue): boolean {
  if (value.inFlight || value.queue.length > 0) return storage.write(key, value)
  storage.remove(key)
  return true
}
