import type { ReaderSettingsStorage } from './reader-settings-storage'
import { serverNow } from './server-clock'

/**
 * `unset` lists keys to drop on the server; a key is never in both `set` and `unset`. `at` is when it
 * was last changed, and `keyAt` when each key changed that changed earlier: the server keeps, per
 * key, the change with the latest time, so changes from several tabs and devices end in the order
 * they were made. Times are on the server's clock (`serverNow`) when `serverClock` is set, otherwise
 * on this device's clock: a change made before the server ever answered, or queued before changes said.
 */
export type PatchOp = {
  kind: 'patch'
  set: Record<string, unknown>
  unset?: string[]
  at: number
  keyAt?: Record<string, number>
  serverClock?: true
  /** Keys of `set` this device created: saved only where nothing holds them yet, and never stale. */
  create?: string[]
}
export type SaveOp = PatchOp | { kind: 'delete'; at: number; serverClock?: true }

/** What is waiting for one server address: the request on its way, if any, then the changes after it. */
export interface StoredQueue {
  inFlight: SaveOp | null
  queue: SaveOp[]
}

/** A change still unsent after this long is dropped: by then another device has likely saved something newer. */
export const STALE_AFTER_MS = 24 * 60 * 60 * 1000

/** One key of a patch: set to `value`, or dropped, at `time`. */
type KeyChange = { time: number } & ({ set: true; value: unknown; create?: true } | { set: false })

function changesOf(op: PatchOp): Map<string, KeyChange> {
  const changes = new Map<string, KeyChange>()
  for (const key of op.unset ?? []) changes.set(key, { time: op.keyAt?.[key] ?? op.at, set: false })
  const created = new Set(op.create ?? [])
  for (const [key, value] of Object.entries(op.set)) {
    changes.set(key, { time: op.keyAt?.[key] ?? op.at, set: true, value, ...(created.has(key) ? { create: true as const } : {}) })
  }
  return changes
}

function patchOf(changes: Map<string, KeyChange>): PatchOp | null {
  if (changes.size === 0) return null
  const at = Math.max(...[...changes.values()].map((change) => change.time))
  const set: Record<string, unknown> = {}
  const unset: string[] = []
  const keyAt: Record<string, number> = {}
  const create: string[] = []
  for (const [key, change] of changes) {
    if (change.set) set[key] = change.value
    else unset.push(key)
    if (change.set && change.create) create.push(key)
    if (change.time < at) keyAt[key] = change.time
  }
  return {
    kind: 'patch',
    set,
    ...(unset.length > 0 ? { unset } : {}),
    at,
    ...(Object.keys(keyAt).length > 0 ? { keyAt } : {}),
    ...(create.length > 0 ? { create } : {}),
  }
}

/**
 * One patch with the effect of `older` then `newer`: on each key the later change wins, whether it
 * sets or drops it, and `newer` when both were made at the same time.
 */
export function mergePatches(older: PatchOp, newer: PatchOp): PatchOp {
  const changes = changesOf(older)
  for (const [key, change] of changesOf(newer)) {
    const before = changes.get(key)
    if (before && change.time < before.time) continue
    // An edit of a key this device created before the server heard of it still creates it.
    const stillCreated = change.set && before?.set && before.create
    changes.set(key, stillCreated ? { ...change, create: true } : change)
  }
  const merged = patchOf(changes) ?? newer
  return newer.serverClock ? { ...merged, serverClock: true } : merged
}

/** Times on two clocks cannot be folded into one change. */
function sameClock(a: SaveOp, b: SaveOp): boolean {
  return a.serverClock === b.serverClock
}

/** Adds a change after the others, folded into the last one when that is a patch too. */
export function enqueue(queue: SaveOp[], op: SaveOp): SaveOp[] {
  const last = queue.at(-1)
  if (op.kind === 'delete') return [op]
  if (last?.kind === 'patch' && sameClock(last, op)) return [...queue.slice(0, -1), mergePatches(last, op)]
  return [...queue, op]
}

/** Puts an op that could not be sent back in front, under any newer change to the same fields. */
export function requeue(queue: SaveOp[], op: SaveOp): SaveOp[] {
  const [next, ...rest] = queue
  if (op.kind === 'delete' || !next) return [op, ...queue]
  if (next.kind === 'delete') return queue
  if (!sameClock(op, next)) return [op, ...queue]
  return [mergePatches(op, next), ...rest]
}

function isSaveOp(value: unknown): value is SaveOp {
  if (typeof value !== 'object' || value === null) return false
  const op = value as { kind?: unknown; at?: unknown; set?: unknown }
  if (typeof op.at !== 'number') return false
  return op.kind === 'delete' || (op.kind === 'patch' && typeof op.set === 'object' && op.set !== null)
}

/** The valid changes of a queue that are not stale yet, whether it was read from storage or kept in memory. */
export function freshQueue(raw: Partial<StoredQueue> | null | undefined, now = Date.now()): StoredQueue {
  const serverOffset = serverNow().at - Date.now()
  const isFresh = (op: SaveOp) => now + (op.serverClock ? serverOffset : 0) - op.at <= STALE_AFTER_MS
  // What a stale change created is kept: nothing newer can exist for a key only this device knew.
  const kept = (op: unknown): SaveOp | null => {
    if (!isSaveOp(op)) return null
    if (isFresh(op)) return op
    if (op.kind !== 'patch' || !op.create?.length) return null
    const set = Object.fromEntries(op.create.filter((key) => Object.hasOwn(op.set, key)).map((key) => [key, op.set[key]]))
    const keyAt = op.keyAt ? Object.fromEntries(Object.entries(op.keyAt).filter(([key]) => Object.hasOwn(set, key))) : {}
    return {
      kind: 'patch',
      set,
      create: Object.keys(set),
      at: op.at,
      ...(Object.keys(keyAt).length > 0 ? { keyAt } : {}),
      ...(op.serverClock ? { serverClock: true as const } : {}),
    }
  }
  const queue = Array.isArray(raw?.queue) ? raw.queue.map(kept).filter((op): op is SaveOp => op !== null) : []
  return { inFlight: kept(raw?.inFlight), queue }
}

export function readQueue(storage: ReaderSettingsStorage, key: string, now = Date.now()): StoredQueue {
  return freshQueue(storage.read<Partial<StoredQueue>>(key), now)
}

/** False when the device storage refused the write. */
export function writeQueue(storage: ReaderSettingsStorage, key: string, value: StoredQueue): boolean {
  if (value.inFlight || value.queue.length > 0) return storage.write(key, value)
  storage.remove(key)
  return true
}

/** What `SharedQueue.read` returns: the stored queue with this tab's unstored changes after it. */
export interface QueueView extends StoredQueue {
  /** How many of `queue`, from the front, are in the device storage; the rest are held only by this tab. */
  stored: number
}

/**
 * The queue of one server address, kept in the device storage and shared by the account's tabs.
 * When the storage refuses a write, this tab holds only the difference beside it, never a copy that
 * would later be written over another tab's changes: its own changes that were never stored, and
 * saved changes the storage could not drop. Any later write that goes through takes both in.
 */
export function sharedQueue(storage: ReaderSettingsStorage, key: string, savesKey: string) {
  let unstored: SaveOp[] = []
  let sentButStored: string[] = []

  function saves(): number {
    const count = storage.read<unknown>(savesKey)
    return typeof count === 'number' ? count : 0
  }

  function read(): QueueView {
    const stored = readQueue(storage, key)
    // Each saved change hides one stored copy of itself: a later change can be the same bytes.
    const unmatched = [...sentButStored]
    const held = (op: SaveOp | null) => {
      const at = op === null ? -1 : unmatched.indexOf(JSON.stringify(op))
      if (at >= 0) unmatched.splice(at, 1)
      return at >= 0
    }
    const inFlight = held(stored.inFlight) ? null : stored.inFlight
    const queue = stored.queue.filter((op) => !held(op))
    sentButStored = sentButStored.filter((sent) => !unmatched.includes(sent))
    unstored = freshQueue({ queue: unstored }).queue
    return { inFlight, queue: [...queue, ...unstored], stored: queue.length }
  }

  /** False when the storage refused it; what this tab held is then still held. */
  function write(value: StoredQueue): boolean {
    if (!writeQueue(storage, key, value)) return false
    unstored = []
    sentButStored = []
    storage.write(savesKey, saves() + 1)
    return true
  }

  return {
    read,
    write,
    /** Moves on every write to the stored queue, from any tab: a server read made before may be out of date. */
    saves,
    add(op: SaveOp) {
      const current = read()
      if (!write({ inFlight: current.inFlight, queue: enqueue(current.queue, op) })) unstored = enqueue(unstored, op)
    },
    /** Takes the first change held only here, to send it, so a change made meanwhile is not folded into it. */
    takeUnstored() {
      unstored = unstored.slice(1)
    },
    /** A change that could not be sent goes back in front; `unstored` says it was held only here. */
    putBack(op: SaveOp, wasUnstored: boolean) {
      if (wasUnstored) unstored = requeue(unstored, op)
      const current = read()
      write(wasUnstored ? { inFlight: current.inFlight, queue: current.queue } : { inFlight: null, queue: requeue(current.queue, op) })
    },
    /**
     * A change the server answered is dropped, here at least when the storage refuses to drop it. A
     * change another tab folded into it while it was on its way is sent again whole: the server keeps
     * per setting the latest time, so a setting sent twice with the same time changes nothing.
     */
    settle(op: SaveOp) {
      sentButStored.push(JSON.stringify(op))
      const current = read()
      write({ inFlight: current.inFlight, queue: current.queue })
    },
  }
}
