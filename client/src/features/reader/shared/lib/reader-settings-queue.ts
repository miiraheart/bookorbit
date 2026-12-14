import type { ReaderSettingsStorage } from './reader-settings-storage'

/**
 * `unset` lists keys to drop on the server; a key is never in both `set` and `unset`. `at` is when it
 * was last changed, and `keyAt` when each key changed that changed earlier, so changes made in two
 * tabs can be put in the order they were made, key by key.
 */
export type PatchOp = { kind: 'patch'; set: Record<string, unknown>; unset?: string[]; at: number; keyAt?: Record<string, number> }
export type SaveOp = PatchOp | { kind: 'delete'; at: number }

/** What is waiting for one server address: the request on its way, if any, then the changes after it. */
export interface StoredQueue {
  inFlight: SaveOp | null
  queue: SaveOp[]
}

/** A change still unsent after this long is dropped: by then another device has likely saved something newer. */
export const STALE_AFTER_MS = 24 * 60 * 60 * 1000

/** One key of a patch: set to `value`, or dropped, at `time`. */
type KeyChange = { time: number } & ({ set: true; value: unknown } | { set: false })

function changesOf(op: PatchOp): Map<string, KeyChange> {
  const changes = new Map<string, KeyChange>()
  for (const key of op.unset ?? []) changes.set(key, { time: op.keyAt?.[key] ?? op.at, set: false })
  for (const [key, value] of Object.entries(op.set)) changes.set(key, { time: op.keyAt?.[key] ?? op.at, set: true, value })
  return changes
}

function patchOf(changes: Map<string, KeyChange>): PatchOp | null {
  if (changes.size === 0) return null
  const at = Math.max(...[...changes.values()].map((change) => change.time))
  const set: Record<string, unknown> = {}
  const unset: string[] = []
  const keyAt: Record<string, number> = {}
  for (const [key, change] of changes) {
    if (change.set) set[key] = change.value
    else unset.push(key)
    if (change.time < at) keyAt[key] = change.time
  }
  return { kind: 'patch', set, ...(unset.length > 0 ? { unset } : {}), at, ...(Object.keys(keyAt).length > 0 ? { keyAt } : {}) }
}

/**
 * One patch with the effect of `older` then `newer`: on each key the later change wins, whether it
 * sets or drops it, and `newer` when both were made at the same time.
 */
export function mergePatches(older: PatchOp, newer: PatchOp): PatchOp {
  const changes = changesOf(older)
  for (const [key, change] of changesOf(newer)) {
    const before = changes.get(key)
    if (!before || change.time >= before.time) changes.set(key, change)
  }
  return patchOf(changes) ?? newer
}

/**
 * A change held by one tab, as it must be sent after the stored ones to keep the order they were made in.
 * A patch loses the keys a later stored change set or dropped. A reset that a later stored reset makes
 * useless is dropped; otherwise it goes out after the stored changes, followed by the stored keys
 * changed after it, so it wipes only what came before it.
 */
export function heldAfter(stored: SaveOp[], held: SaveOp): SaveOp[] {
  const lastReset = Math.max(-Infinity, ...stored.flatMap((op) => (op.kind === 'delete' ? [op.at] : [])))
  const storedChanges = stored.flatMap((op) => (op.kind === 'patch' ? [...changesOf(op)] : []))
  if (held.kind === 'delete') {
    if (lastReset > held.at) return []
    const kept = new Map(storedChanges.filter(([, change]) => change.time > held.at))
    const reset: SaveOp = { kind: 'delete', at: Math.max(held.at, ...stored.map((op) => op.at)) }
    const patch = patchOf(kept)
    return patch ? [reset, patch] : [reset]
  }
  const changes = changesOf(held)
  for (const [key, change] of changes) {
    if (lastReset > change.time || storedChanges.some(([storedKey, other]) => storedKey === key && other.time > change.time)) changes.delete(key)
  }
  const patch = patchOf(changes)
  return patch ? [patch] : []
}

/** `head` without the keys it still holds from `sent`, unchanged since: what another tab folded into it stays. */
export function withoutSent(head: PatchOp, sent: PatchOp): PatchOp | null {
  const changes = changesOf(head)
  for (const [key, change] of changesOf(sent)) {
    const kept = changes.get(key)
    const same = kept && kept.time === change.time && JSON.stringify(kept) === JSON.stringify(change)
    if (same) changes.delete(key)
  }
  return patchOf(changes)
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

/** The valid changes of a queue that are not stale yet, whether it was read from storage or kept in memory. */
export function freshQueue(raw: Partial<StoredQueue> | null | undefined, now = Date.now()): StoredQueue {
  const fresh = (op: unknown): op is SaveOp => isSaveOp(op) && now - op.at <= STALE_AFTER_MS
  const queue = Array.isArray(raw?.queue) ? raw.queue.filter(fresh) : []
  return { inFlight: fresh(raw?.inFlight) ? raw.inFlight : null, queue }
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
    const all = [stored.inFlight, ...stored.queue].filter((op): op is SaveOp => op !== null)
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
    unstored = freshQueue({ queue: unstored }).queue.flatMap((op) => heldAfter(all, op))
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
    /** A change the server answered is dropped, here at least when the storage refuses to drop it. */
    settle(op: SaveOp) {
      sentButStored.push(JSON.stringify(op))
      const current = read()
      const [head, ...rest] = current.queue
      // Sent while still first in the stored queue, it may have had another tab's change folded into it.
      const folded = op.kind === 'patch' && head?.kind === 'patch' && current.stored > 0
      const queue = folded ? [withoutSent(head, op), ...rest].filter((next): next is SaveOp => next !== null) : current.queue
      write({ inFlight: current.inFlight, queue })
    },
  }
}
