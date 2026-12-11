import { Injectable } from '@nestjs/common';

/**
 * One Goodreads conversation for the whole app: the nightly pass and pages opened on demand take
 * turns, one request at a time, and each waits the spacing after the last request anyone sent.
 */
@Injectable()
export class DiscoverPace {
  lastSentAt: number | null = null;
  private tail: Promise<void> = Promise.resolve();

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
}
