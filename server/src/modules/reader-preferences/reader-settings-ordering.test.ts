import { orderedPatch, orderedPut, orderedReset, type OrderScope, type StoredInOrder } from './reader-settings-ordering';

const NOW = 1_800_000_000_000;
const BOOK: OrderScope = { legacyTimes: true, builtin: null, keepOmitted: ['readAlongRate'] };
const DEFAULTS: OrderScope = { legacyTimes: false, builtin: { fontSize: 16, lineHeight: 1.5 }, keepOmitted: ['readAlongRate'] };
const nothing: StoredInOrder = { settings: null, rowChangedAt: null, clock: { resetAt: null, keyTimes: {} } };
const at = (now: number) => ({ now });

describe('a book save kept in the order the changes were made', () => {
  it('keeps the newer value when the older change arrives last', () => {
    const newer = orderedPatch(nothing, { set: { fontSize: 26 }, unset: [], times: { fontSize: NOW - 1_000 } }, at(NOW), BOOK);
    const older = orderedPatch(newer, { set: { fontSize: 22 }, unset: [], times: { fontSize: NOW - 5_000 } }, at(NOW), BOOK);
    expect(older.settings).toEqual({ fontSize: 26 });
  });

  it('does not let an older reset wipe a newer change', () => {
    const newer = orderedPatch(nothing, { set: { lineHeight: 2 }, unset: [], times: { lineHeight: NOW - 1_000 } }, at(NOW), BOOK);
    const reset = orderedReset(newer, NOW - 5_000, at(NOW), BOOK);
    expect(reset.settings).toEqual({ lineHeight: 2 });
  });

  it('keeps the time of a dropped setting after its row empties, so an older value arriving later stays out', () => {
    const set = orderedPatch(nothing, { set: { fontSize: 20 }, unset: [], times: { fontSize: NOW - 9_000 } }, at(NOW), BOOK);
    const dropped = orderedPatch(set, { set: {}, unset: ['fontSize'], times: { fontSize: NOW - 1_000 } }, at(NOW), BOOK);
    expect(dropped.settings).toBeNull();
    const late = orderedPatch(dropped, { set: { fontSize: 24 }, unset: [], times: { fontSize: NOW - 5_000 } }, at(NOW), BOOK);
    expect(late.settings).toBeNull();
  });

  it("keeps a font family of null, which means the book's own font, apart from a dropped key", () => {
    const saved = orderedPatch(nothing, { set: { fontFamily: null }, unset: [], times: { fontFamily: NOW - 10 } }, at(NOW), BOOK);
    expect(saved.settings).toEqual({ fontFamily: null });
    expect(Object.hasOwn(saved.settings!, 'fontFamily')).toBe(true);
  });

  it('applies a re-sent change once, with the same value', () => {
    const change = { set: { fontSize: 20 }, unset: [], times: { fontSize: NOW - 1_000 } };
    const once = orderedPatch(nothing, change, at(NOW), BOOK);
    expect(orderedPatch(once, change, at(NOW), BOOK)).toEqual(once);
  });

  it('counts settings saved before changes had times as changed when their row last did', () => {
    const legacy: StoredInOrder = { settings: { fontSize: 18 }, rowChangedAt: NOW - 3_000, clock: { resetAt: null, keyTimes: {} } };
    const older = orderedPatch(legacy, { set: { fontSize: 30 }, unset: [], times: { fontSize: NOW - 6_000 } }, at(NOW), BOOK);
    expect(older.settings).toEqual({ fontSize: 18 });
    expect(older.clock.keyTimes.fontSize).toBe(NOW - 3_000);
    const newer = orderedPatch(legacy, { set: { fontSize: 30 }, unset: [], times: { fontSize: NOW - 1_000 } }, at(NOW), BOOK);
    expect(newer.settings).toEqual({ fontSize: 30 });
  });

  it('lets a client that sends no times win by arrival, as before', () => {
    const timed = orderedPatch(nothing, { set: { fontSize: 26 }, unset: [], times: { fontSize: NOW } }, at(NOW), BOOK);
    expect(orderedPatch(timed, { set: { fontSize: 18 }, unset: [] }, at(NOW), BOOK).settings).toEqual({ fontSize: 18 });
    expect(orderedReset(timed, undefined, at(NOW), BOOK).settings).toBeNull();
  });

  it('stores something from a full save, drops the settings it leaves out and keeps the read-along settings it does not know', () => {
    const stored = orderedPatch(
      nothing,
      {
        set: { fontSize: 20, lineHeight: 2, readAlongRate: 1.5 },
        unset: [],
        times: { fontSize: NOW - 9, lineHeight: NOW - 9, readAlongRate: NOW - 9 },
      },
      at(NOW - 5),
      BOOK,
    );
    expect(orderedPut(stored, { fontSize: 22 }, at(NOW), BOOK).settings).toEqual({ fontSize: 22, readAlongRate: 1.5 });
  });
});

describe('default settings kept in order', () => {
  it('stay a full object with the built-in values under them', () => {
    const saved = orderedPatch(nothing, { set: { fontSize: 20 }, unset: [], times: { fontSize: NOW - 10 } }, at(NOW), DEFAULTS);
    expect(saved.settings).toEqual({ fontSize: 20, lineHeight: 1.5 });
  });

  it('create no row from a change that was not kept', () => {
    const reset = orderedReset(nothing, NOW - 10, at(NOW), DEFAULTS);
    expect(reset.settings).toBeNull();
    expect(orderedPatch(reset, { set: { fontSize: 20 }, unset: [], times: { fontSize: NOW - 50 } }, at(NOW), DEFAULTS).settings).toBeNull();
  });

  it('store a full save from an older client as it was sent, with no built-in values added', () => {
    expect(orderedPut(nothing, { fontSize: 20 }, at(NOW), DEFAULTS).settings).toEqual({ fontSize: 20 });
  });

  it('keep the built-in values under what survives a reset', () => {
    const saved = orderedPatch(nothing, { set: { fontSize: 20 }, unset: [], times: { fontSize: NOW - 10 } }, at(NOW), DEFAULTS);
    const reset = orderedReset(saved, NOW - 50, at(NOW), DEFAULTS);
    expect(reset.settings).toEqual({ fontSize: 20, lineHeight: 1.5 });
  });
});
