import type { WordProviderStatus } from '@bookorbit/types';

/** Waits after consecutive failures: 30 s, then 2 min, then 10 min until Reverso answers again. */
export const REVERSO_BACKOFF_MS = [30_000, 120_000, 600_000] as const;
/** A rate-limit reply is honoured as Reverso gives it, within a day. */
const REVERSO_MAX_RETRY_AFTER_MS = 24 * 60 * 60 * 1000;

/** Reverso is not asked right now: it failed or blocked a moment ago. */
export class ReversoUnavailableError extends Error {
  constructor(readonly status: WordProviderStatus) {
    super('Reverso is unavailable for now');
    this.name = 'ReversoUnavailableError';
  }
}

export interface ReversoPacerOptions {
  backoffMs?: readonly number[];
  now?: () => number;
}

/**
 * One Reverso request in flight at a time; no gap and no daily limit. Only when Reverso itself
 * errors or blocks does it rest: 30 s, 2 min, then 10 min while failures continue, or exactly
 * what a rate-limit reply asks. A success clears it, and the reader can skip a rest with "Try
 * again now". Kept in memory: a restart forgets a rest, which is safe.
 */
export class ReversoPacer {
  private readonly backoffMs: readonly number[];
  private readonly now: () => number;
  private queue: Promise<unknown> = Promise.resolve();
  private failures = 0;
  private unavailableUntil = 0;

  constructor(options: ReversoPacerOptions = {}) {
    this.backoffMs = options.backoffMs ?? REVERSO_BACKOFF_MS;
    this.now = options.now ?? Date.now;
  }

  status(): WordProviderStatus {
    if (this.unavailableUntil > this.now()) return { state: 'unavailable', retryAt: new Date(this.unavailableUntil).toISOString() };
    return { state: 'ok', retryAt: null };
  }

  /** Runs `task` after the requests before it. Throws `ReversoUnavailableError` without running it while Reverso rests. */
  run<T>(task: () => Promise<T>): Promise<T> {
    const turn = this.queue.then(() => {
      const status = this.status();
      if (status.state !== 'ok') throw new ReversoUnavailableError(status);
      return task();
    });
    this.queue = turn.catch(() => undefined);
    return turn;
  }

  markSuccess(): void {
    this.failures = 0;
    this.unavailableUntil = 0;
  }

  /** Returns when Reverso is asked again. `retryAfterMs` is what a rate-limit reply asked for. */
  markFailure(retryAfterMs?: number): Date {
    this.failures++;
    const step = this.backoffMs[Math.min(this.failures, this.backoffMs.length) - 1] ?? 0;
    const wait = retryAfterMs === undefined ? step : Math.min(REVERSO_MAX_RETRY_AFTER_MS, Math.max(0, retryAfterMs));
    this.unavailableUntil = this.now() + wait;
    return new Date(this.unavailableUntil);
  }

  /** "Try again now": the next request goes to Reverso even while it rests; a new failure still counts. */
  skipRest(): void {
    this.unavailableUntil = 0;
  }
}
