/** The server's clock on every reader settings answer, in ms. */
const SERVER_TIME_HEADER = 'X-Server-Time'

let best: { offset: number; roundTrip: number } | null = null

/**
 * Learns how far this device's clock is from the server's, from one answer sent at `sentAt` and
 * received at `answeredAt` (this device's clock). The quickest answer is kept: the server read its
 * clock somewhere inside the round trip, and the shorter that is, the closer its middle is to it.
 */
export function learnServerTime(res: Response, sentAt: number, answeredAt: number): void {
  const serverTime = Number(res.headers?.get?.(SERVER_TIME_HEADER))
  if (!Number.isFinite(serverTime) || serverTime <= 0) return
  const roundTrip = answeredAt - sentAt
  if (best && best.roundTrip < roundTrip) return
  best = { offset: serverTime - (sentAt + answeredAt) / 2, roundTrip }
}

/**
 * Now on the server's clock, the time a change is stamped with, so the order the server keeps does
 * not depend on this device's clock. Before any answer it is this device's clock, said so, and the
 * request then tells the server when it left.
 */
export function serverNow(): { at: number; onDevice: boolean } {
  return best ? { at: Math.round(Date.now() + best.offset), onDevice: false } : { at: Date.now(), onDevice: true }
}

/** Forgets the measure, at sign-out: the next session measures again. */
export function forgetServerTime(): void {
  best = null
}
