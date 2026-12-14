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
export function sharedQueue(storage: ReaderSettingsStorage, key: string) {
  let unstored: SaveOp[] = []
  let sentButStored: string[] = []

  function read(): QueueView {
    const stored = readQueue(storage, key)
    const held = (op: SaveOp | null) => op !== null && sentButStored.includes(JSON.stringify(op))
    sentButStored = sentButStored.filter((sent) => [stored.inFlight, ...stored.queue].some((op) => JSON.stringify(op) === sent))
    unstored = freshQueue({ queue: unstored }).queue
    const queue = stored.queue.filter((op) => !held(op))
    return { inFlight: held(stored.inFlight) ? null : stored.inFlight, queue: [...queue, ...unstored], stored: queue.length }
  }

  /** False when the storage refused it; what this tab held is then still held. */
  function write(value: StoredQueue): boolean {
    if (!writeQueue(storage, key, value)) return false
    unstored = []
    sentButStored = []
    return true
  }

  return {
    read,
    write,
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
      const current = read()
      if (!write({ inFlight: null, queue: requeue(current.queue, op) }) && wasUnstored) unstored = requeue(unstored, op)
    },
    /** A change the server answered is dropped, here at least when the storage refuses to drop it. */
    settle(op: SaveOp) {
      sentButStored.push(JSON.stringify(op))
      const current = read()
      write({ inFlight: current.inFlight, queue: current.queue })
    },
  }
}
