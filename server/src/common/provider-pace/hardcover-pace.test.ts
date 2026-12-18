import { ProviderThrottleError } from '../../modules/metadata-fetch/provider-throttle.error';
import { HardcoverPace, readRateLimitWait } from './hardcover-pace';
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

  it('refuses at once, rather than queueing for hours, once the day is used up', async () => {
    const { pace, call } = pacedWithClock();

    await call('a');
    pace.observe(new Headers({ RateLimit: '"Free (JWT)";r=4;t=0, "daily";r=0;t=23777' }));
    const refused = await call('b').catch((err: unknown) => err);

    expect(refused).toBeInstanceOf(ProviderThrottleError);
    expect((refused as ProviderThrottleError).retryAfterSeconds).toBe(23777);
  });

  it('holds the next call until the reset the server names when no requests are left', async () => {
    const { pace, sent, call } = pacedWithClock();

    await call('a');
    pace.observe(new Headers({ RateLimit: 'limit=60, remaining=0, reset=20' }));
    await call('b');

    expect(sent[1].at - sent[0].at).toBe(20_000);
  });

  it('treats a reset longer than a day as a refusal for a minute, not a wait of years', async () => {
    const { pace, sent, call, advance } = pacedWithClock();

    await call('a');
    pace.observe(new Headers({ RateLimit: 'limit=60, remaining=0, reset=1797600000' }));
    const refused = await call('b').catch((err: unknown) => err);
    advance(60_000);
    await call('c');

    expect(refused).toBeInstanceOf(ProviderThrottleError);
    expect((refused as ProviderThrottleError).retryAfterSeconds).toBe(60);
    expect(sent.map((s) => s.label)).toEqual(['a', 'c']);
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
    expect(readRateLimitWait(new Headers({ RateLimit: value })).waitMs).toBe(wait);
  });

  // Hardcover's own answer, captured 2026-12-18: one header carries the minute and the daily policy.
  it.each([
    ['"Free (JWT)";r=4;t=0, "daily";r=4999;t=23777', 0],
    ['"Free (JWT)";r=0;t=12, "daily";r=4999;t=23777', 12_000],
    ['"Free (JWT)";r=4;t=0, "daily";r=0;t=23777', 23_777_000],
    ['"Free (JWT)";r=0;t=12, "daily";r=0;t=23777', 23_777_000],
  ])('waits for the longest reset among the policies with nothing left: %s', (value, wait) => {
    expect(readRateLimitWait(new Headers({ RateLimit: value })).waitMs).toBe(wait);
  });

  it.each([
    ['"default";r=0;t=60', { waitMs: 60_000, refuse: false }],
    ['"default";r=0;t=61', { waitMs: 61_000, refuse: true }],
    ['"daily";r=0;t=86400', { waitMs: 86_400_000, refuse: true }],
    ['"daily";r=0;t=86401', { waitMs: 60_000, refuse: true }],
    ['limit=60, remaining=0, reset=1797600000', { waitMs: 60_000, refuse: true }],
    ['"Free (JWT)";r=0;t=12, "daily";r=0;t=1797600000', { waitMs: 60_000, refuse: true }],
  ])('refuses past the minute, and reads a reset past a day as a one minute refusal: %s', (value, expected) => {
    expect(readRateLimitWait(new Headers({ RateLimit: value }))).toEqual(expected);
  });

  it.each([null, '', 'nonsense', 'remaining=0'])('changes nothing for an unreadable header: %j', (value) => {
    expect(readRateLimitWait(new Headers(value === null ? {} : { RateLimit: value }))).toEqual({
      waitMs: 0,
      refuse: false,
    });
  });
});
