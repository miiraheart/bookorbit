import { Injectable } from '@nestjs/common';

import { ProviderThrottleError } from '../../modules/metadata-fetch/provider-throttle.error';
import { PROVIDER_DELAYS_MS } from '../../modules/metadata-fetch/providers/provider-constants';
import { sleep } from '../../modules/metadata-fetch/providers/provider-utils';
import { isBackgroundWork } from './pace-lane';

const DEFAULT_PAUSE_SECONDS = 60;
/** This limit is per minute: a longer reset is read as a misreading, held to this. */
export const MAX_RATE_LIMIT_WAIT_MS = 5 * 60_000;
/** A reset this large (September 2001 onwards) is a moment in seconds since 1970, never a count of seconds. */
const EPOCH_SECONDS_FLOOR = 1_000_000_000;
const DAY_SECONDS = 86_400;
const DAILY_POLICY = /^\s*"daily"/i;

interface Waiter {
  background: boolean;
  /** Hands the caller the call that marks its request as started, which is when the next slot is counted from. */
  resolve: (start: () => void) => void;
  reject: (error: unknown) => void;
  detach: () => void;
}

/** One `RateLimit` header carries several policies: `"Free (JWT)";r=4;t=0, "daily";r=4999;t=23777`. */
function rateLimitPolicies(headers: Headers): string[] {
  return (headers.get('RateLimit') ?? '').split(/,(?=\s*")/);
}

/** Requests left and the reset of one policy, in either draft form and in any order. */
function requestsLeft(policy: string): { remaining: string | null; reset: string | null } {
  return {
    remaining: /(?:^|[\s,;])(?:remaining|r)=(\d+)/i.exec(policy)?.[1] ?? null,
    reset: /(?:^|[\s,;])(?:reset|t)=(\d+)/i.exec(policy)?.[1] ?? null,
  };
}

function resetWaitMs(reset: string, nowMs: number): number {
  const seconds = Number(reset);
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.max(0, seconds >= EPOCH_SECONDS_FLOOR ? seconds * 1000 - nowMs : seconds * 1000);
}

/**
 * How long the daily policy holds every call once its requests are used, or zero. A reset more than
 * a day away cannot be right, so it only counts as the default pause and the next answer corrects it.
 */
export function readDailyPauseSeconds(headers: Headers, nowMs: number = Date.now()): number {
  const daily = rateLimitPolicies(headers).find((policy) => DAILY_POLICY.test(policy)) ?? '';
  const { remaining, reset } = requestsLeft(daily);
  if (remaining === null || reset === null || Number(remaining) !== 0) return 0;
  const seconds = Math.ceil(resetWaitMs(reset, nowMs) / 1000);
  return seconds > DAY_SECONDS ? DEFAULT_PAUSE_SECONDS : seconds;
}

/**
 * How long the server says to wait before the next request: the reset of a `RateLimit` header that
 * has no requests left, in either draft form ("remaining=0, reset=20" or `"default";r=0;t=20`).
 * The daily policy is read apart, by readDailyPauseSeconds. Zero when requests are left or the
 * header cannot be read, which leaves the plain spacing in charge.
 * A reset larger than the seconds since 1970 is a moment, not a wait; any wait is held to
 * MAX_RATE_LIMIT_WAIT_MS, so a misread header cannot hold every call for days.
 */
export function readRateLimitWait(headers: Headers, nowMs: number = Date.now()): number {
  const perMinute = rateLimitPolicies(headers)
    .filter((policy) => !DAILY_POLICY.test(policy))
    .join(',');
  const left = requestsLeft(perMinute);
  const remaining = left.remaining ?? headers.get('RateLimit-Remaining');
  const reset = left.reset ?? headers.get('RateLimit-Reset');
  if (remaining === null || reset === null || Number(remaining) !== 0) return 0;
  return Math.min(resetWaitMs(reset, nowMs), MAX_RATE_LIMIT_WAIT_MS);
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
    const start = await this.turn(signal);
    start();
    try {
      return await work();
    } catch (err) {
      if (err instanceof ProviderThrottleError) this.pause(err.retryAfterSeconds ?? DEFAULT_PAUSE_SECONDS);
      throw err;
    }
  }

  /** Reads the server's own count of requests left: the next call waits for the minute's reset, or is refused until the day's. */
  observe(headers: Headers): void {
    const wait = readRateLimitWait(headers, this.now());
    if (wait > 0) this.nextSlotAt = Math.max(this.nextSlotAt, this.now() + wait);
    const dailyPause = readDailyPauseSeconds(headers, this.now());
    if (dailyPause > 0) this.pause(dailyPause);
  }

  private pause(seconds: number): void {
    this.pausedUntil = Math.max(this.pausedUntil, this.now() + seconds * 1000);
  }

  private pausedError(): ProviderThrottleError | null {
    const left = this.pausedUntil - this.now();
    return left > 0 ? new ProviderThrottleError(Math.ceil(left / 1000), 'Hardcover pause') : null;
  }

  private turn(signal?: AbortSignal): Promise<() => void> {
    const paused = this.pausedError();
    if (paused) return Promise.reject(paused);
    if (signal?.aborted) return Promise.reject(abortError(signal));

    return new Promise<() => void>((resolve, reject) => {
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
        // The next slot counts from when this request really starts, not from this hand-over: busy work between the
        // two would otherwise let the next request follow at once.
        await new Promise<void>((started) =>
          waiter.resolve(() => {
            this.nextSlotAt = Math.max(this.nextSlotAt, this.now() + PROVIDER_DELAYS_MS.HARDCOVER_RATE_LIMIT);
            started();
          }),
        );
      }
    } finally {
      this.dispatching = false;
    }
  }
}
