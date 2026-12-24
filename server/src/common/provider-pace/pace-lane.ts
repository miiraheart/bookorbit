import { AsyncLocalStorage } from 'node:async_hooks';

const lane = new AsyncLocalStorage<'background'>();

/**
 * Marks provider calls made inside `fn` as work nobody is waiting on, so a shared pace serves a
 * person first. Anything not marked counts as a person waiting.
 */
export function runAsBackgroundWork<T>(fn: () => Promise<T>): Promise<T> {
  return lane.run('background', fn);
}

export function isBackgroundWork(): boolean {
  return lane.getStore() === 'background';
}
