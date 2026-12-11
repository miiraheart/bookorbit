import type { WordProviderStatus } from '@bookorbit/types';

export const REVERSO_MIN_GAP_MS = 2_500;
export const REVERSO_DAILY_CAP = 300;
export const REVERSO_COOLDOWN_MS = 60 * 60 * 1000;
const REVERSO_MAX_COOLDOWN_MS = 24 * 60 * 60 * 1000;

/** Reverso is not asked: it failed recently, or today's requests are used up. */
export class ReversoUnavailableError extends Error {
  constructor(readonly status: WordProviderStatus) {
    super(status.state === 'capped' ? "Today's Reverso lookups are used up" : 'Reverso is unavailable for now');
    this.name = 'ReversoUnavailableError';
  }
}

export interface ReversoPacerOptions {
  minGapMs?: number;
  dailyCap?: number;
  cooldownMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/**
 * One Reverso request at a time, at least `minGapMs` apart, at most `dailyCap` a day. A failure
 * makes Reverso unavailable for an hour, doubling on each failure in a row up to a day; a success
 * clears it. Kept in memory: a restart starts a fresh day and forgets a cooldown, which is safe.
 */
export class ReversoPacer {
  private readonly minGapMs: number;
  private readonly dailyCap: number;
  private readonly cooldownMs: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private queue: Promise<unknown> = Promise.resolve();
  private lastStartedAt = Number.NEGATIVE_INFINITY;
  private day = '';
  private usedToday = 0;
  private failures = 0;
  private unavailableUntil = 0;

  constructor(options: ReversoPacerOptions = {}) {
    this.minGapMs = options.minGapMs ?? REVERSO_MIN_GAP_MS;
    this.dailyCap = options.dailyCap ?? REVERSO_DAILY_CAP;
    this.cooldownMs = options.cooldownMs ?? REVERSO_COOLDOWN_MS;
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  status(): WordProviderStatus {
    this.rollDay();
    const now = this.now();
    if (this.unavailableUntil > now) {
      return { state: 'unavailable', retryAt: new Date(this.unavailableUntil).toISOString(), usedToday: this.usedToday, dailyCap: this.dailyCap };
    }
    if (this.usedToday >= this.dailyCap) return { state: 'capped', retryAt: null, usedToday: this.usedToday, dailyCap: this.dailyCap };
    return { state: 'ok', retryAt: null, usedToday: this.usedToday, dailyCap: this.dailyCap };
  }

  /** Runs `task` in turn. Throws `ReversoUnavailableError` without running it when Reverso is off. */
  run<T>(task: () => Promise<T>): Promise<T> {
    const turn = this.queue.then(async () => {
      const status = this.status();
      if (status.state !== 'ok') throw new ReversoUnavailableError(status);
      const wait = this.lastStartedAt + this.minGapMs - this.now();
      if (wait > 0) await this.sleep(wait);
      this.lastStartedAt = this.now();
      this.usedToday++;
      return task();
    });
    this.queue = turn.catch(() => undefined);
    return turn;
  }

  markSuccess(): void {
    this.failures = 0;
    this.unavailableUntil = 0;
  }

  /** Returns when Reverso is tried again. */
  markFailure(): Date {
    this.failures++;
    const cooldown = Math.min(REVERSO_MAX_COOLDOWN_MS, this.cooldownMs * 2 ** (this.failures - 1));
    this.unavailableUntil = this.now() + cooldown;
    return new Date(this.unavailableUntil);
  }

  private rollDay(): void {
    const today = dayKey(this.now());
    if (today === this.day) return;
    this.day = today;
    this.usedToday = 0;
  }
}
