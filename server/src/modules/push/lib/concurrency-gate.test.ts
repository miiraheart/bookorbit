import { ConcurrencyGate } from './concurrency-gate';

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
});
