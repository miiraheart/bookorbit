import type { DiscoverRefreshStatus } from '@bookorbit/types';

import { sourceFill } from './discover-source-fill';

const STARTED = '2026-12-18T03:30:00.000Z';

function pass(change: Partial<DiscoverRefreshStatus> = {}): DiscoverRefreshStatus {
  return {
    runId: 1,
    kind: 'nightly',
    running: true,
    startedAt: STARTED,
    finishedAt: null,
    feedsOk: 3,
    feedsFailed: 1,
    feedsPlanned: 40,
    currentSource: 'apple-fr',
    doneSources: ['goodreads-charts'],
    errorCode: null,
    requests: 9,
    stopReason: null,
    ...change,
  };
}

const after = new Date(Date.parse(STARTED) + 60_000);
const before = new Date(Date.parse(STARTED) - 86_400_000);

describe('sourceFill', () => {
  it('says which source is being read, which are done, and which wait their turn', () => {
    expect(sourceFill('apple-fr', true, pass(), [])).toEqual({ state: 'reading', error: null });
    expect(sourceFill('goodreads-charts', true, pass(), [{ lastAttemptAt: after, lastError: null }])).toEqual({ state: 'done', error: null });
    expect(sourceFill('goodreads-lists', true, pass(), [])).toEqual({ state: 'waiting', error: null });
  });

  it('marks a done source failed only for a feed that failed in this pass, with its reason', () => {
    expect(sourceFill('goodreads-charts', true, pass(), [{ lastAttemptAt: after, lastError: 'HTTP 503' }])).toEqual({
      state: 'failed',
      error: 'HTTP 503',
    });
    expect(sourceFill('goodreads-charts', true, pass(), [{ lastAttemptAt: before, lastError: 'HTTP 503' }])).toEqual({ state: 'done', error: null });
  });

  it('shows the source a pass stopped on as failed with the stop, not as not reached', () => {
    const stopped = pass({
      running: false,
      currentSource: 'goodreads-prizes',
      errorCode: 'challenge',
      stopReason: 'Goodreads asked for a check',
      finishedAt: STARTED,
    });
    expect(sourceFill('goodreads-prizes', true, stopped, [])).toEqual({ state: 'failed', error: 'Goodreads asked for a check' });
    expect(sourceFill('goodreads-lists', true, stopped, [])).toEqual({ state: 'not-reached', error: null });
  });

  it('shows a source a stop cut off as not reached, and nothing for sources the pass does not read', () => {
    const stopped = pass({ running: false, currentSource: null, errorCode: 'challenge', finishedAt: STARTED });
    expect(sourceFill('goodreads-lists', true, stopped, [])).toEqual({ state: 'not-reached', error: null });
    expect(sourceFill('goodreads-lists', true, pass({ running: false, currentSource: null }), [])).toBeNull();
    expect(sourceFill('goodreads-lists', false, pass(), [])).toBeNull();
    expect(sourceFill('noosfere', true, pass(), [])).toBeNull();
    expect(sourceFill('noosfere', true, pass({ kind: 'slow', currentSource: 'noosfere' }), [])).toEqual({ state: 'reading', error: null });
    expect(sourceFill('apple-fr', true, null, [])).toBeNull();
  });
});
