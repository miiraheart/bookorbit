import { Injectable } from '@nestjs/common';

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
 * anyone sent. A challenge or a lasting throttle seen by the pass, a list page or a lookup pauses all of them; the
 * book checks after the pass stop only themselves (see `checkBooks` in `discover-book-checks.ts`).
 */
@Injectable()
export class DiscoverPace {
  lastSentAt: number | null = null;
  pausedUntil = 0;
  private tail: Promise<void> = Promise.resolve();

  pause(until: number): void {
    this.pausedUntil = Math.max(this.pausedUntil, until);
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
