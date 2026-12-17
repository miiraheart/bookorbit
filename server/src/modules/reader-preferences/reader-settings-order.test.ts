import { applyTimedChange, applyTimedReset, emptyOrderedSettings, type OrderedSettings } from '@bookorbit/types';

type Event = { kind: 'set'; key: string; value: string; at: number } | { kind: 'unset'; key: string; at: number } | { kind: 'reset'; at: number };

function apply(state: OrderedSettings, event: Event): OrderedSettings {
  if (event.kind === 'reset') return applyTimedReset(state, event.at);
  if (event.kind === 'set') return applyTimedChange(state, { set: { [event.key]: event.value }, unset: [], times: { [event.key]: event.at } });
  return applyTimedChange(state, { set: {}, unset: [event.key], times: { [event.key]: event.at } });
}

/** What the reader meant: every change in the order it was made; a reset after the changes of its own time. */
function intended(events: Event[]): Record<string, unknown> {
  const sorted = events
    .map((event, arrival) => ({ event, arrival }))
    .sort((a, b) => a.event.at - b.event.at || rank(a.event) - rank(b.event) || a.arrival - b.arrival);
  const settings: Record<string, unknown> = {};
  for (const { event } of sorted) {
    if (event.kind === 'reset') for (const key of Object.keys(settings)) delete settings[key];
    else if (event.kind === 'set') settings[event.key] = event.value;
    else delete settings[event.key];
  }
  return settings;
}

const rank = (event: Event) => (event.kind === 'reset' ? 1 : 0);

function eventsOf(writer: string): Event[] {
  return [1, 2, 3].flatMap((at) => [
    { kind: 'set', key: 'fontSize', value: `${writer}${at}`, at } as const,
    { kind: 'set', key: 'lineHeight', value: `${writer}${at}`, at } as const,
    { kind: 'unset', key: 'fontSize', at } as const,
    { kind: 'reset', at } as const,
  ]);
}

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, index) => permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [item, ...rest]));
}

describe('settings ordered by the time of each change', () => {
  it('ends as if every change arrived in the order it was made, for any two or three writers in any arrival order', () => {
    const wrong: string[] = [];
    const a = eventsOf('a');
    const b = eventsOf('b');
    const c = eventsOf('c');
    const runs: Event[][] = [...a.flatMap((x) => b.map((y) => [x, y])), ...a.flatMap((x) => b.flatMap((y) => c.map((z) => [x, y, z])))];
    for (const events of runs) {
      // Two changes to one key at one time have no order but arrival: those runs are checked by the tie test below.
      if (sameKeySameTime(events)) continue;
      const expected = intended(events);
      for (const arrival of permutations(events)) {
        const result = arrival.reduce(apply, emptyOrderedSettings()).settings;
        if (JSON.stringify(sortKeys(result)) !== JSON.stringify(sortKeys(expected))) wrong.push(JSON.stringify(arrival));
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
  });

  it('lets the later arrival win between two changes to one setting made at the same time', () => {
    const first: Event = { kind: 'set', key: 'fontSize', value: 'first', at: 5 };
    const second: Event = { kind: 'set', key: 'fontSize', value: 'second', at: 5 };
    expect([first, second].reduce(apply, emptyOrderedSettings()).settings).toEqual({ fontSize: 'second' });
    expect([second, first].reduce(apply, emptyOrderedSettings()).settings).toEqual({ fontSize: 'first' });
  });

  it('lets a reset win over a change made at the same time, whichever arrives first', () => {
    const change: Event = { kind: 'set', key: 'fontSize', value: 'x', at: 5 };
    const reset: Event = { kind: 'reset', at: 5 };
    expect([change, reset].reduce(apply, emptyOrderedSettings()).settings).toEqual({});
    expect([reset, change].reduce(apply, emptyOrderedSettings()).settings).toEqual({});
  });

  it('keeps the time of a dropped setting, so an older value arriving later stays out', () => {
    const state = apply(apply(emptyOrderedSettings(), { kind: 'unset', key: 'fontSize', at: 30 }), {
      kind: 'set',
      key: 'fontSize',
      value: 'old',
      at: 20,
    });
    expect(state.settings).toEqual({});
    expect(state.clock.keyTimes.fontSize).toBe(30);
  });

  it('cannot be led to write through the object prototype by a setting name', () => {
    const state = applyTimedChange(emptyOrderedSettings(), {
      set: JSON.parse('{"__proto__":"x"}') as Record<string, unknown>,
      unset: [],
      times: { ['__proto__']: 1 },
    });
    expect(Object.getPrototypeOf(state.settings)).toBe(Object.prototype);
    expect(Object.hasOwn(state.settings, '__proto__')).toBe(true);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });
});

function sameKeySameTime(events: Event[]): boolean {
  const seen = new Set<string>();
  for (const event of events) {
    if (event.kind === 'reset') continue;
    const id = `${event.key}@${event.at}`;
    if (seen.has(id)) return true;
    seen.add(id);
  }
  return false;
}

function sortKeys(value: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));
}
