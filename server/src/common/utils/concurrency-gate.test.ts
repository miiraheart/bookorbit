import { ConcurrencyGate, GateQueueFullError } from './concurrency-gate';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

describe('ConcurrencyGate', () => {
  it('never runs more than the limit, even when new work arrives while a slot is handed over', async () => {
    const gate = new ConcurrencyGate(2);
    let active = 0;
    let peak = 0;
    const pending: Array<() => void> = [];
    const task = () => {
      active++;
      peak = Math.max(peak, active);
      const d = deferred();
      pending.push(() => {
        active--;
        d.resolve();
      });
      return d.promise;
    };

    const runs = [gate.run(task), gate.run(task), gate.run(task), gate.run(task)];
    await Promise.resolve();
    expect(active).toBe(2);

    pending.shift()!();
    runs.push(gate.run(task));
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(active).toBe(2);

    while (pending.length > 0 || active > 0) {
      pending.shift()?.();
      for (let i = 0; i < 10; i++) await Promise.resolve();
    }
    await Promise.all(runs);
    expect(peak).toBe(2);
  });

  it('frees the slot when a task throws', async () => {
    const gate = new ConcurrencyGate(1);
    await expect(gate.run(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    await expect(gate.run(() => Promise.resolve('next'))).resolves.toBe('next');
  });

  function heldTasks() {
    let active = 0;
    let peak = 0;
    const releases: Array<() => void> = [];
    const order: string[] = [];
    const task =
      (name: string, fail = false) =>
      () => {
        active++;
        peak = Math.max(peak, active);
        order.push(name);
        const d = deferred();
        releases.push(() => {
          active--;
          d.resolve();
        });
        return d.promise.then(() => {
          if (fail) throw new Error(`${name} failed`);
          return name;
        });
      };
    const settle = async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    };
    const drain = async () => {
      while (releases.length > 0) {
        releases.shift()!();
        await settle();
      }
    };
    return { task, order, releases, settle, drain, active: () => active, peak: () => peak };
  }

  it('drops the oldest waiting tasks once the queue passes its cap', async () => {
    const gate = new ConcurrencyGate(1, 2);
    const h = heldTasks();
    const running = gate.run(h.task('running'));
    const queued = ['w1', 'w2', 'w3', 'w4'].map((name) => gate.run(h.task(name)));
    await h.settle();

    await expect(queued[0]).rejects.toBeInstanceOf(GateQueueFullError);
    await expect(queued[1]).rejects.toBeInstanceOf(GateQueueFullError);

    await h.drain();
    await expect(Promise.all([running, queued[2], queued[3]])).resolves.toEqual(['running', 'w3', 'w4']);
    expect(h.order).toEqual(['running', 'w3', 'w4']);
  });

  it('runs a priority task before every waiting normal task and never drops it', async () => {
    const gate = new ConcurrencyGate(1, 1);
    const h = heldTasks();
    const running = gate.run(h.task('running'));
    const normal = gate.run(h.task('normal'));
    const test = gate.run(h.task('test'), { priority: true });
    const later = gate.run(h.task('later'));
    await h.settle();

    await expect(normal).rejects.toBeInstanceOf(GateQueueFullError);
    await h.drain();
    await expect(Promise.all([running, test, later])).resolves.toEqual(['running', 'test', 'later']);
    expect(h.order).toEqual(['running', 'test', 'later']);
  });

  it('still runs exactly the limit at once after drops and failures', async () => {
    const gate = new ConcurrencyGate(2, 1);
    const h = heldTasks();
    const first = [gate.run(h.task('a', true)), gate.run(h.task('b')), gate.run(h.task('c')), gate.run(h.task('d'))];
    await h.settle();
    await h.drain();
    const settled = await Promise.allSettled(first);
    expect(settled.map((s) => s.status)).toEqual(['rejected', 'fulfilled', 'rejected', 'fulfilled']);

    const second = ['e', 'f', 'g'].map((name) => gate.run(h.task(name)));
    await h.settle();
    expect(h.active()).toBe(2);
    await h.drain();
    await Promise.all(second);
    expect(h.peak()).toBe(2);
  });
});
