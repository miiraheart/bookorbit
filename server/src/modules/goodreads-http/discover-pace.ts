import { Inject, Injectable, Logger, type OnModuleInit, Optional } from '@nestjs/common';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { GoodreadsPaceRepository } from './goodreads-pace.repository';

/** Goodreads asked for a pause (a bot challenge or a lasting throttle) and it is not over: nothing is sent. */
export class DiscoverPausedError extends Error {
  constructor(readonly until: number) {
    super(`paused after a Goodreads challenge or throttle until ${new Date(until).toISOString()}`);
    this.name = 'DiscoverPausedError';
  }
}

export interface PaceClock {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

/**
 * One Goodreads conversation for the whole app: the nightly pass, list pages opened on demand and book
 * lookups for the sheet take turns, one request at a time, each after the spacing since the last request
 * anyone sent. A challenge or a lasting throttle seen by any of them pauses all of them.
 */
@Injectable()
export class DiscoverPace implements OnModuleInit {
  private readonly logger = new Logger(DiscoverPace.name);
  lastSentAt: number | null = null;
  pausedUntil = 0;
  private tail: Promise<void> = Promise.resolve();

  constructor(@Optional() @Inject(GoodreadsPaceRepository) private readonly store?: GoodreadsPaceRepository) {}

  /** A pause still running when the server stopped holds after the restart. */
  async onModuleInit(): Promise<void> {
    if (!this.store) return;
    const startedAt = Date.now();
    try {
      const stored = await this.store.pausedUntil();
      if (stored !== null) this.pausedUntil = Math.max(this.pausedUntil, stored);
    } catch (err) {
      this.logFail('load', startedAt, err);
    }
  }

  pause(until: number): void {
    this.pausedUntil = Math.max(this.pausedUntil, until);
    if (!this.store) return;
    const startedAt = Date.now();
    void this.store.extendPause(until).catch((err: unknown) => this.logFail('save', startedAt, err));
  }

  private logFail(step: 'load' | 'save', startedAt: number, err: unknown): void {
    const errorClass = err instanceof Error ? err.constructor.name : 'Error';
    const error = sanitizeLogValue(err instanceof Error ? err.message : String(err));
    this.logger.warn(
      `[goodreads.pace_pause] [fail] step=${step} durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="${error}" - shared Goodreads pause not ${step === 'load' ? 'read' : 'stored'}`,
    );
  }

  isPaused(now: number): boolean {
    return now < this.pausedUntil;
  }

  async exclusive<T>(work: () => Promise<T>): Promise<T> {
    const previous = this.tail;
    let release!: () => void;
    this.tail = new Promise<void>((resolve) => (release = resolve));
    await previous;
    try {
      return await work();
    } finally {
      release();
    }
  }

  /** One request in turn: refused while paused, otherwise sent once the spacing since the last request has passed. */
  spaced<T>(spacingMs: number, clock: PaceClock, work: () => Promise<T>): Promise<T> {
    return this.exclusive(async () => {
      if (this.isPaused(clock.now())) throw new DiscoverPausedError(this.pausedUntil);
      if (this.lastSentAt !== null) {
        const wait = this.lastSentAt + spacingMs - clock.now();
        if (wait > 0) await clock.sleep(wait);
      }
      if (this.isPaused(clock.now())) throw new DiscoverPausedError(this.pausedUntil);
      this.lastSentAt = clock.now();
      try {
        return await work();
      } finally {
        this.lastSentAt = clock.now();
      }
    });
  }
}
