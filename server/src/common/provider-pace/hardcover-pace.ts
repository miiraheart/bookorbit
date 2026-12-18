import { Injectable } from '@nestjs/common';

import { ProviderThrottleError } from '../../modules/metadata-fetch/provider-throttle.error';
import { PROVIDER_DELAYS_MS } from '../../modules/metadata-fetch/providers/provider-constants';
import { sleep } from '../../modules/metadata-fetch/providers/provider-utils';
import { isBackgroundWork } from './pace-lane';

const DEFAULT_PAUSE_SECONDS = 60;
const MINUTE_WINDOW_MS = 60_000;

interface Waiter {
  background: boolean;
  resolve: () => void;
  reject: (error: unknown) => void;
  detach: () => void;
}

/** Hardcover's longest window is a day; a reset beyond it is not a delay in seconds (a timestamp, a misread). */
const MAX_RESET_SECONDS = 86_400;

export interface RateLimitWait {
  waitMs: number;
  /** Past the minute window: callers are refused at once instead of queueing for hours. */
  refuse: boolean;
}

/**
 * How long the server says to wait before the next request: the longest reset among the policies of a
 * `RateLimit` header that have no requests left. Hardcover sends two in one header, the minute and the
 * day (`"Free (JWT)";r=4;t=0, "daily";r=4999;t=23777`); the older single form (`remaining=0, reset=20`)
 * and the separate `RateLimit-Remaining` and `RateLimit-Reset` headers are read too. Zero when every
 * policy has requests left or the header cannot be read, which leaves the plain spacing in charge.
 * A reset longer than a day is read as a refusal for the default pause, so a bad value never holds
 * every call for longer than the next answer takes to correct it.
 */
export function readRateLimitWait(headers: Headers): RateLimitWait {
  const value = headers.get('RateLimit');
  const policies = value ? (/(?:^|[\s,;])r=\d/i.test(value) ? value.split(/,(?=\s*")/) : [value]) : [];
  let seconds = 0;
  for (const policy of policies) {
    const remaining = /(?:^|[\s,;])(?:remaining|r)=(\d+)/i.exec(policy)?.[1];
    const reset = /(?:^|[\s,;])(?:reset|t)=(\d+)/i.exec(policy)?.[1];
    seconds = Math.max(seconds, resetSeconds(remaining, reset));
  }
  if (policies.length === 0) seconds = resetSeconds(headers.get('RateLimit-Remaining'), headers.get('RateLimit-Reset'));
  if (seconds > MAX_RESET_SECONDS) return { waitMs: DEFAULT_PAUSE_SECONDS * 1000, refuse: true };
  const waitMs = seconds * 1000;
  return { waitMs, refuse: waitMs > MINUTE_WINDOW_MS };
}

function resetSeconds(remaining: string | null | undefined, reset: string | null | undefined): number {
  if (remaining == null || reset == null || Number(remaining) !== 0) return 0;
  const seconds = Number(reset);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
}

function abortError(signal: AbortSignal | undefined): Error {
  return signal?.reason instanceof Error ? signal.reason : new Error('The operation was aborted');
}

/**
 * One queue for every call made with the server's own Hardcover key (metadata fetch, Author Works),
 * so together they stay under the per-minute limit. Calls start one spacing apart and are not held
 * while their answer travels. A person waiting is served before background work, and a 429 seen by
 * anyone pauses everyone. Hardcover sync uses each reader's own key and has its own queue.
 */
@Injectable()
export class HardcoverPace {
  now = (): number => Date.now();
  sleep = (ms: number, signal?: AbortSignal): Promise<void> => sleep(ms, signal);

  private readonly queue: Waiter[] = [];
  private dispatching = false;
  private nextSlotAt = 0;
  private pausedUntil = 0;

  async run<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    await this.turn(signal);
    try {
      return await work();
    } catch (err) {
      if (err instanceof ProviderThrottleError) this.pause(err.retryAfterSeconds ?? DEFAULT_PAUSE_SECONDS);
      throw err;
    }
  }

  /** Reads the server's own count of requests left: the next call waits for a minute's reset, or is refused until the day's. */
  observe(headers: Headers): void {
    const { waitMs, refuse } = readRateLimitWait(headers);
    if (refuse) this.pause(waitMs / 1000);
    else if (waitMs > 0) this.nextSlotAt = Math.max(this.nextSlotAt, this.now() + waitMs);
  }

  private pause(seconds: number): void {
    this.pausedUntil = Math.max(this.pausedUntil, this.now() + seconds * 1000);
  }

  private pausedError(): ProviderThrottleError | null {
    const left = this.pausedUntil - this.now();
    return left > 0 ? new ProviderThrottleError(Math.ceil(left / 1000), 'Hardcover pause') : null;
  }

  private turn(signal?: AbortSignal): Promise<void> {
    const paused = this.pausedError();
    if (paused) return Promise.reject(paused);
    if (signal?.aborted) return Promise.reject(abortError(signal));

    return new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        const index = this.queue.indexOf(waiter);
        if (index >= 0) this.queue.splice(index, 1);
        reject(abortError(signal));
      };
      const waiter: Waiter = {
        background: isBackgroundWork(),
        resolve,
        reject,
        detach: () => signal?.removeEventListener('abort', onAbort),
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      const firstBackground = this.queue.findIndex((queued) => queued.background);
      if (waiter.background || firstBackground < 0) this.queue.push(waiter);
      else this.queue.splice(firstBackground, 0, waiter);
      void this.dispatch();
    });
  }

  private async dispatch(): Promise<void> {
    if (this.dispatching) return;
    this.dispatching = true;
    try {
      while (this.queue.length > 0) {
        // An answer read while asleep may have moved the next slot later, so the wait is checked again.
        for (let wait = this.nextSlotAt - this.now(); wait > 0; wait = this.nextSlotAt - this.now()) await this.sleep(wait);
        const waiter = this.queue.shift();
        if (!waiter) break;
        waiter.detach();
        const paused = this.pausedError();
        if (paused) {
          waiter.reject(paused);
          continue;
        }
        this.nextSlotAt = Math.max(this.nextSlotAt, this.now() + PROVIDER_DELAYS_MS.HARDCOVER_RATE_LIMIT);
        waiter.resolve();
      }
    } finally {
      this.dispatching = false;
    }
  }
}
