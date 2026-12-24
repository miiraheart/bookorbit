import { describe, expect, it } from 'vitest';

import { backMoveTolerance, isStaleBackMove, parseSeenAt, progressWriterKey, type ProgressWriter } from './progress-guard.utils';

const IPAD = 'session:11';
const IPHONE = 'session:12';
const IPAD_SAVED_AT = new Date('2026-12-20T21:47:00.000Z');

const writer = (writtenBy: string | null, seenAt: Date | null = null): ProgressWriter => ({ writtenBy, seenAt });
const ipadPosition = { percentage: 63.46, writtenBy: IPAD, stamp: IPAD_SAVED_AT };
const iphoneResume = { percentage: 29.75, tolerance: backMoveTolerance(102229) };

describe('isStaleBackMove', () => {
  it('refuses a device that never saw 63% moving it back to 29.75%', () => {
    expect(isStaleBackMove(ipadPosition, iphoneResume, writer(IPHONE))).toBe(true);
  });

  it('lets the device that wrote 63% go back', () => {
    expect(isStaleBackMove(ipadPosition, iphoneResume, writer(IPAD))).toBe(false);
  });

  it('lets a device that says it saw 63% go back', () => {
    expect(isStaleBackMove(ipadPosition, iphoneResume, writer(IPHONE, IPAD_SAVED_AT))).toBe(false);
  });

  it('refuses a device that saw only an older position', () => {
    expect(isStaleBackMove(ipadPosition, iphoneResume, writer(IPHONE, new Date('2026-12-16T21:40:00.000Z')))).toBe(true);
  });

  it('always lets a move forward land', () => {
    expect(isStaleBackMove(ipadPosition, { percentage: 64, tolerance: 0.5 }, writer(IPHONE))).toBe(false);
  });

  it('lets a small step back land from any device', () => {
    expect(isStaleBackMove(ipadPosition, { percentage: 63.2, tolerance: 0.5 }, writer(IPHONE))).toBe(false);
  });

  // No sign-in is on record for a position saved before writers were kept, or moved by KOReader, a
  // Kobo or an import: nothing says who saw it, so the time checks alone decide, as before.
  it('does not judge a position no sign-in is on record for', () => {
    expect(isStaleBackMove({ ...ipadPosition, writtenBy: null }, iphoneResume, writer(IPHONE))).toBe(false);
  });

  it('does not judge a write from a path that names no sign-in, which keeps its own freshness rules', () => {
    expect(isStaleBackMove(ipadPosition, iphoneResume, writer(null))).toBe(false);
  });

  it('lets anything land where nothing was saved', () => {
    expect(isStaleBackMove(null, iphoneResume, writer(IPHONE))).toBe(false);
    expect(isStaleBackMove({ ...ipadPosition, percentage: null }, iphoneResume, writer(IPHONE))).toBe(false);
  });

  it('judges a text position by its CFI when both have one, since clients count percentages differently', () => {
    const stored = { ...ipadPosition, cfi: 'epubcfi(/6/40!/4/2/1:0)' };
    expect(isStaleBackMove(stored, { percentage: 61, cfi: 'epubcfi(/6/40!/4/8/1:0)', tolerance: 0.5 }, writer(IPHONE))).toBe(false);
    expect(isStaleBackMove(stored, { percentage: 29.75, cfi: 'epubcfi(/6/18!/4/2/1:0)', tolerance: 0.5 }, writer(IPHONE))).toBe(true);
  });
});

describe('backMoveTolerance', () => {
  it('allows two minutes of a short recording and half a point of a long one', () => {
    expect(backMoveTolerance(3600)).toBeCloseTo(3.333, 2);
    expect(backMoveTolerance(102229)).toBe(0.5);
    expect(backMoveTolerance(null)).toBe(0.5);
  });
});

describe('progressWriterKey', () => {
  it('names the sign-in or the API key', () => {
    expect(progressWriterKey({ credential: { kind: 'session', sessionId: 12 } })).toBe('session:12');
    expect(progressWriterKey({ sessionId: 12 })).toBe('session:12');
    expect(
      progressWriterKey({
        credential: { kind: 'api_key', keyId: 3, keyName: 'k', audience: 'api', access: 'write', libraryIds: null, ownerIsSuperuser: false },
      }),
    ).toBe('api-key:3');
    expect(progressWriterKey({})).toBeNull();
  });
});

describe('parseSeenAt', () => {
  it('reads an ISO stamp and ignores anything else', () => {
    expect(parseSeenAt('2026-12-20T21:47:00.000Z')).toEqual(IPAD_SAVED_AT);
    expect(parseSeenAt(undefined)).toBeNull();
    expect(parseSeenAt('nope')).toBeNull();
  });
});
