/** Rejects a waiting task that was dropped because the queue grew past its cap. */
export class GateQueueFullError extends Error {
  override readonly name = 'GateQueueFullError';
}

interface Waiter {
  resolve: () => void;
  reject: (err: Error) => void;
}

export interface GateRunOptions {
  /** Waits ahead of every normal task and is never dropped. */
  priority?: boolean;
}

/**
 * Process-wide bound on concurrent tasks. A finishing task hands its slot straight to the next
 * waiter instead of releasing it, so a caller arriving in between cannot push the count past the limit.
 * At most `maxWaiting` normal tasks wait; past that the oldest one is dropped with a GateQueueFullError.
 */
export class ConcurrencyGate {
  private active = 0;
  private readonly priorityWaiting: Waiter[] = [];
  private readonly waiting: Waiter[] = [];

  constructor(
    private readonly limit: number,
    private readonly maxWaiting = Number.POSITIVE_INFINITY,
  ) {}

  async run<T>(task: () => Promise<T>, options: GateRunOptions = {}): Promise<T> {
    if (this.active < this.limit) this.active++;
    else await this.enqueue(options.priority === true);
    try {
      return await task();
    } finally {
      const next = this.priorityWaiting.shift() ?? this.waiting.shift();
      if (next) next.resolve();
      else this.active--;
    }
  }

  private enqueue(priority: boolean): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      (priority ? this.priorityWaiting : this.waiting).push({ resolve, reject });
      while (this.waiting.length > this.maxWaiting) this.waiting.shift()!.reject(new GateQueueFullError('Concurrency gate queue is full'));
    });
  }
}
