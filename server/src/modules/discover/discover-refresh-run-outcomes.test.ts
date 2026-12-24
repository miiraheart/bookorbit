import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DAY, nightlyPaths, NOW, quietNight, readerPass, setup } from './discover-refresh.test-helpers';

const HOUR = 60 * 60 * 1000;
const challengeOnThirdPage = (_: string, call: number) => (call === 3 ? { status: 202, body: '' } : null);
const PAIRS = [...Array(10).keys()].map((n) => ({ itemKey: `gr:${900_000 + n}`, libraryKey: `gr:${800_000 + n}` }));

function logLines() {
  const lines: string[] = [];
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(Logger.prototype, level).mockImplementation((line: unknown) => void lines.push(String(line)));
  }
  return lines;
}

describe('Discover pass outcomes', () => {
  afterEach(() => vi.restoreAllMocks());

  it('keeps the outcome of a stopped pass when its progress cannot be written', async () => {
    const { service, runs, runsService, pace, calls } = setup({ override: challengeOnThirdPage });
    const begin = runsService.begin;
    runsService.begin = async (kind, requestedBy) => {
      const record = await begin(kind, requestedBy);
      return { ...record, report: () => Promise.reject(new Error('connection reset')) };
    };
    const status = await service.run(false);
    expect(status.stopReason).toMatch(/challenge/);
    expect(pace.isPaused(NOW + HOUR)).toBe(true);
    expect(runs[0]!.ended).toMatchObject({ status: 'failed', failure: { code: 'challenge' } });
    expect(calls.prune).toBe(1);
    expect(calls.deleteOrphanItems).toBe(1);
  });

  it('pauses Goodreads as soon as a bot check stops the pass, before the clean-up, and keeps the pause if the clean-up fails', async () => {
    const { service, pace, repo, runs } = setup({ override: challengeOnThirdPage });
    const pausedAtCleanUp: boolean[] = [];
    repo.deleteOrphanItems = () => {
      pausedAtCleanUp.push(pace.isPaused(NOW + HOUR));
      return Promise.reject(new Error('db gone'));
    };
    await service.run(false);
    expect(pausedAtCleanUp).toEqual([true]);
    expect(pace.isPaused(NOW + HOUR)).toBe(true);
    expect(runs[0]!.ended).toMatchObject({ status: 'failed' });
  });

  it('pauses Goodreads when a title lookup of the slow pass meets a bot check, as its run says', async () => {
    const goodreadsChallenge = (path: string) => (path.startsWith('/') ? { status: 202, body: '' } : null);
    const { service, pace, runs, paths } = setup({
      feeds: [...quietNight, ...readerPass(NOW - 30 * DAY)],
      sources: { disabled: [] },
      override: goodreadsChallenge,
    });
    await service.slowPass();
    expect(paths.some((path) => path.startsWith('/'))).toBe(true);
    expect(pace.isPaused(NOW + HOUR)).toBe(true);
    expect(runs[0]!.ended).toMatchObject({ status: 'failed', failure: { code: 'challenge' } });
  }, 60_000);

  it('ends a pass whose lists were all read as completed when only the book checks stop', async () => {
    const afterLists = (_: string, call: number) => (call > nightlyPaths.length ? { status: 202, body: '' } : null);
    const { service, runs, stored } = setup({ feeds: quietNight, pairs: PAIRS, override: afterLists });
    const status = await service.run(false);
    expect(status.feedsFailed).toBe(0);
    expect(status.stopReason).toBeNull();
    expect(stored.get('stop:checks')).toMatchObject({ reason: expect.stringMatching(/bot challenge/) });
    expect(runs[0]!.ended).toMatchObject({ status: 'completed', failure: null });
  });

  it('records no slow run while nooSFere, Livraddict and the BnF are all off', async () => {
    const { service, runs, paths } = setup({
      feeds: [...quietNight, ...readerPass(NOW - 30 * DAY)],
      sources: { disabled: ['noosfere', 'livraddict', 'bnf-nouveautes'] },
    });
    await service.slowPass();
    expect(paths).toEqual([]);
    expect(runs).toEqual([]);
  });

  it('credits a slow pass to the admin who asked for it', async () => {
    const { service, runs } = setup({ feeds: [...quietNight, ...readerPass(NOW - 30 * DAY)], sources: { disabled: [] } });
    await service.slowPass(7);
    expect(runs[0]).toMatchObject({ kind: 'slow', requestedBy: 7 });
  }, 60_000);

  it('holds the pass slot until its end is written, and answers with its own ending', async () => {
    const { service, runsService } = setup({ feeds: quietNight });
    let written!: () => void;
    const begin = runsService.begin;
    runsService.begin = async (kind, requestedBy) => {
      const record = await begin(kind, requestedBy);
      return { ...record, end: () => new Promise<void>((resolve) => (written = resolve)) };
    };
    const first = service.run(false);
    await vi.waitFor(() => expect(written).toBeTypeOf('function'));
    expect(service.status().running).toBe(true);
    expect(await service.launch('slow', 7)).toBe(false);
    written();
    const ended = await first;
    expect(ended).toMatchObject({ running: false, feedsOk: expect.any(Number) });
    expect(ended.feedsOk).toBeGreaterThan(0);
  });

  it('keeps the book checks in the counts when the clean-up after them fails', async () => {
    const { service, runs, repo, paths } = setup({ feeds: quietNight, pairs: PAIRS });
    repo.deleteOrphanItems = () => Promise.reject(new Error('db gone'));
    const status = await service.run(false);
    expect(paths.length).toBeGreaterThan(nightlyPaths.length);
    expect(status.requests).toBe(paths.length);
    expect(runs[0]!.ended).toMatchObject({ status: 'failed', counts: { requests: paths.length } });
  });

  it('still pauses Goodreads on a bot check when the failed feed cannot be written', async () => {
    const { service, repo, pace, runs } = setup({ override: challengeOnThirdPage });
    repo.markFeedFailed = () => Promise.reject(new Error('db gone'));
    await service.run(false);
    expect(pace.isPaused(NOW + HOUR)).toBe(true);
    expect(runs[0]!.ended).toMatchObject({ status: 'failed', failure: { code: 'challenge' } });
  });

  it('answers a launch only once its run exists, and no when nothing started', async () => {
    const off = setup({ feeds: [...quietNight, ...readerPass(NOW - 30 * DAY)], sources: { disabled: ['noosfere', 'livraddict', 'bnf-nouveautes'] } });
    expect(await off.service.launch('slow', 7)).toBe(false);
    expect(off.runs).toEqual([]);

    const broken = setup({ feeds: quietNight });
    broken.runsService.begin = () => Promise.reject(new Error('db gone'));
    expect(await broken.service.launch('nightly', 7)).toBe(false);

    const t = setup({ feeds: quietNight });
    expect(await t.service.launch('full', 7)).toBe(true);
    expect(t.runs[0]).toMatchObject({ kind: 'full', requestedBy: 7 });
    await vi.waitFor(() => expect(t.service.status().running).toBe(false));
  }, 60_000);

  it('logs a pass with start and end phases only, the stop code and the orphans on the end line', async () => {
    const lines = logLines();
    const { service, repo } = setup({ override: challengeOnThirdPage });
    repo.deleteOrphanItems = () => Promise.resolve(3);
    await service.run(false);
    const pass = lines.filter((line) => line.startsWith('[discover.refresh] '));
    expect(pass.every((line) => /^\[discover\.refresh\] \[(start|end|fail)\] /.test(line))).toBe(true);
    expect(pass[0]).toMatch(/^\[discover\.refresh\] \[start\] runId=1 kind=nightly /);
    expect(pass.at(-1)).toMatch(/\[end\] runId=1 kind=nightly .*stopped=challenge orphans=3/);
  });
});
