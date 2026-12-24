import { ProviderThrottleError } from '../../modules/metadata-fetch/provider-throttle.error';
import { HardcoverPace, MAX_RATE_LIMIT_WAIT_MS, readDailyPauseSeconds, readRateLimitWait } from './hardcover-pace';
import { runAsBackgroundWork } from './pace-lane';

/** A clock that only moves when the pace sleeps, so spacing is exact and nothing really waits. */
function pacedWithClock() {
  const pace = new HardcoverPace();
  let clock = 1_000_000;
  const sent: { label: string; at: number }[] = [];
  pace.now = () => clock;
  pace.sleep = async (ms: number, signal?: AbortSignal) => {
    signal?.throwIfAborted();
    await Promise.resolve();
    clock += ms;
    signal?.throwIfAborted();
  };
  const call = (label: string, signal?: AbortSignal) =>
    pace.run(() => {
      sent.push({ label, at: clock });
      return Promise.resolve(label);
    }, signal);
  return { pace, sent, call, advance: (ms: number) => (clock += ms), now: () => clock };
}

describe('HardcoverPace', () => {
  it('spaces every call one second apart, whoever sends it', async () => {
    const { sent, call } = pacedWithClock();

    await Promise.all([call('a'), call('b'), call('c')]);

    expect(sent.map((s) => s.label)).toEqual(['a', 'b', 'c']);
    expect(sent[1].at - sent[0].at).toBe(1_000);
    expect(sent[2].at - sent[1].at).toBe(1_000);
  });

  it('counts the next slot from when a request starts, so busy work after its turn cannot shorten the gap', async () => {
    const { pace, sent, call, advance, now } = pacedWithClock();
    const turn = (pace as unknown as { turn: () => Promise<() => void> }).turn.bind(pace);

    const start = await turn();
    advance(1_500);
    start();
    const startedAt = now();
    await call('next');

    expect(sent[0].at - startedAt).toBe(1_000);
  });

  it('serves a person waiting before background work queued earlier', async () => {
    const { sent, call } = pacedWithClock();

    const first = call('first');
    const background = runAsBackgroundWork(() => Promise.all([call('bg1'), call('bg2')]));
    const person = call('person');
    await Promise.all([first, background, person]);

    expect(sent.map((s) => s.label)).toEqual(['first', 'person', 'bg1', 'bg2']);
  });

  it('does not hold the queue while a slow answer is on its way', async () => {
    const { pace, sent, call } = pacedWithClock();
    let finishSlow!: () => void;
    const slow = pace.run(() => new Promise<string>((resolve) => (finishSlow = () => resolve('slow'))));
    await Promise.resolve();

    const quick = await call('quick');

    expect(quick).toBe('quick');
    expect(sent.map((s) => s.label)).toEqual(['quick']);
    finishSlow();
    await expect(slow).resolves.toBe('slow');
  });

  it('pauses every caller after a 429, refusing at once until the wait is over', async () => {
    const { pace, call, advance } = pacedWithClock();

    await expect(
      pace.run(() => {
        throw new ProviderThrottleError(30);
      }),
    ).rejects.toBeInstanceOf(ProviderThrottleError);

    const refused = await call('during').catch((err: unknown) => err);
    expect(refused).toBeInstanceOf(ProviderThrottleError);
    expect((refused as ProviderThrottleError).retryAfterSeconds).toBe(30);

    advance(30_000);
    await expect(call('after')).resolves.toBe('after');
  });

  it('pauses for a minute when a 429 names no wait', async () => {
    const { pace, call, advance } = pacedWithClock();
    await pace
      .run(() => {
        throw new ProviderThrottleError();
      })
      .catch(() => undefined);

    advance(59_000);
    await expect(call('early')).rejects.toBeInstanceOf(ProviderThrottleError);
    advance(1_000);
    await expect(call('late')).resolves.toBe('late');
  });

  it('lets an aborted caller leave the queue without using a turn', async () => {
    const { sent, call } = pacedWithClock();
    const controller = new AbortController();

    const first = call('first');
    const gone = call('gone', controller.signal);
    controller.abort();
    const next = call('next');

    await expect(gone).rejects.toThrow();
    await Promise.all([first, next]);
    expect(sent.map((s) => s.label)).toEqual(['first', 'next']);
    expect(sent[1].at - sent[0].at).toBe(1_000);
  });

  it('holds the next call until the reset the server names when no requests are left', async () => {
    const { pace, sent, call } = pacedWithClock();

    await call('a');
    pace.observe(new Headers({ RateLimit: 'limit=60, remaining=0, reset=20' }));
    await call('b');

    expect(sent[1].at - sent[0].at).toBe(20_000);
  });
});

describe('HardcoverPace with a slow answer', () => {
  it('holds a call already waiting when an answer arrives with no requests left', async () => {
    const pace = new HardcoverPace();
    let clock = 0;
    const sent: { label: string; at: number }[] = [];
    let wake!: () => void;
    pace.now = () => clock;
    pace.sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        wake = () => {
          clock += ms;
          resolve();
        };
      });
    const call = (label: string) =>
      pace.run(() => {
        sent.push({ label, at: clock });
        return Promise.resolve(label);
      });

    await call('a');
    const b = call('b');
    await Promise.resolve();
    clock += 500;
    pace.observe(new Headers({ RateLimit: 'limit=60, remaining=0, reset=20' }));
    wake();
    await Promise.resolve();
    await Promise.resolve();
    wake();
    await b;

    expect(sent[1].at - sent[0].at).toBe(20_500);
  });
});

describe('readRateLimitWait', () => {
  it.each([
    ['limit=60, remaining=0, reset=20', 20_000],
    ['"default";r=0;t=15', 15_000],
    ['limit=60, remaining=12, reset=20', 0],
    ['"default";r=4;t=15', 0],
  ])('reads %s', (value, wait) => {
    expect(readRateLimitWait(new Headers({ RateLimit: value }))).toBe(wait);
  });

  it('reads a reset given as a moment since 1970 as the time left until it, and one already past as no wait', () => {
    const now = 1_798_000_000_000;
    expect(readRateLimitWait(new Headers({ RateLimit: 'remaining=0, reset=1798000030' }), now)).toBe(30_000);
    expect(readRateLimitWait(new Headers({ RateLimit: 'remaining=0, reset=1797999000' }), now)).toBe(0);
  });

  it('holds any wait to five minutes, so a misread header cannot hold every call for days', () => {
    expect(readRateLimitWait(new Headers({ RateLimit: 'remaining=0, reset=86400' }))).toBe(MAX_RATE_LIMIT_WAIT_MS);
    expect(readRateLimitWait(new Headers({ RateLimit: 'remaining=0, reset=1898000000' }), 1_798_000_000_000)).toBe(MAX_RATE_LIMIT_WAIT_MS);
  });

  it.each([null, '', 'nonsense', 'remaining=0'])('changes nothing for an unreadable header: %j', (value) => {
    expect(readRateLimitWait(new Headers(value === null ? {} : { RateLimit: value }))).toBe(0);
  });
});

describe('the daily limit Hardcover names beside the one per minute', () => {
  it('refuses at once until the day resets, rather than queueing for hours, once the day is used up', async () => {
    const { pace, sent, call, advance } = pacedWithClock();
    pace.observe(new Headers({ RateLimit: '"Free (JWT)";r=4;t=0, "daily";r=0;t=23777' }));

    await expect(call('early')).rejects.toMatchObject({ retryAfterSeconds: 23_777 });
    expect(sent).toEqual([]);
    advance(23_777_000);
    await expect(call('next day')).resolves.toBe('next day');
  });

  it('keeps to the wait of a minute when the day has requests left, in either order', () => {
    expect(readRateLimitWait(new Headers({ RateLimit: '"Free (JWT)";r=0;t=12, "daily";r=4999;t=23777' }))).toBe(12_000);
    expect(readRateLimitWait(new Headers({ RateLimit: '"daily";r=4999;t=23777, "Free (JWT)";r=0;t=12' }))).toBe(12_000);
  });

  it.each([
    ['"daily";r=0;t=86400', 86_400],
    ['"daily";r=0;t=1798000030', 30],
    ['"daily";r=0;t=1898000000', 60],
    ['"daily";r=0;t=86401', 60],
    ['"daily";t=23777;r=0', 23_777],
    ['"daily";r=0;w=86400;t=23777', 23_777],
    ['"daily";r=12;t=23777', 0],
    ['"daily";r=0', 0],
    ['"Free (JWT)";r=0;t=12', 0],
    ['nonsense', 0],
  ])('reads %s as a pause of %i seconds', (value, seconds) => {
    expect(readDailyPauseSeconds(new Headers({ RateLimit: value }), 1_798_000_000_000)).toBe(seconds);
  });
});
