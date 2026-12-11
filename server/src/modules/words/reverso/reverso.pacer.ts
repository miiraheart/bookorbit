import type { WordProviderStatus } from '@bookorbit/types';

export const REVERSO_COOLDOWN_MS = 60 * 60 * 1000;
const REVERSO_MAX_COOLDOWN_MS = 24 * 60 * 60 * 1000;

/** Reverso is not asked right now: it failed or blocked a moment ago. */
export class ReversoUnavailableError extends Error {
  constructor(readonly status: WordProviderStatus) {
    super('Reverso is unavailable for now');
    this.name = 'ReversoUnavailableError';
  }
}

export interface ReversoPacerOptions {
  cooldownMs?: number;
  now?: () => number;
}

/**
 * One Reverso request in flight at a time; no gap and no daily limit. Only when Reverso itself
 * errors or blocks does it rest, an hour at first and doubling while failures continue, up to a
 * day. A success clears it. Kept in memory: a restart forgets a rest, which is safe.
 */
export class ReversoPacer {
  private readonly cooldownMs: number;
  private readonly now: () => number;
  private queue: Promise<unknown> = Promise.resolve();
  private failures = 0;
  private unavailableUntil = 0;

  constructor(options: ReversoPacerOptions = {}) {
    this.cooldownMs = options.cooldownMs ?? REVERSO_COOLDOWN_MS;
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

  /** Returns when Reverso is asked again. */
  markFailure(): Date {
    this.failures++;
    const cooldown = Math.min(REVERSO_MAX_COOLDOWN_MS, this.cooldownMs * 2 ** (this.failures - 1));
    this.unavailableUntil = this.now() + cooldown;
    return new Date(this.unavailableUntil);
  }
}
