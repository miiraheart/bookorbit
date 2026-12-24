import { describe, expect, it, vi } from 'vitest';

import {
  backMoveTolerance,
  isStaleBackMove,
  parseSeenAt,
  progressWriterKey,
  refusesStaleBackMove,
  storedNarrationPosition,
  storedTextPosition,
  type ProgressWriter,
} from './progress-guard.utils';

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

describe('refusesStaleBackMove', () => {
  const logger = { log: vi.fn<(message: string) => void>() };
  const context = (isMarkedRead?: () => Promise<boolean>) => ({
    userId: 1,
    bookId: 6672,
    half: 'audio' as const,
    route: 'test',
    startedAt: Date.now(),
    isMarkedRead,
  });

  it('refuses and logs the stale resume', async () => {
    await expect(refusesStaleBackMove(logger, ipadPosition, iphoneResume, writer(IPHONE), context())).resolves.toBe(true);
    expect(logger.log).toHaveBeenCalledWith(expect.stringContaining('[progress.guard] [end] userId=1 bookId=6672 half=audio'));
  });

  it('lets any device start over a book another one finished', async () => {
    const finished = { ...ipadPosition, percentage: 100 };
    await expect(refusesStaleBackMove(logger, finished, { percentage: 0, tolerance: 0.5 }, writer(IPHONE), context())).resolves.toBe(false);
  });

  it('lets any device start over a book marked read, and asks only for a move to the start', async () => {
    const isMarkedRead = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
    await expect(
      refusesStaleBackMove(logger, ipadPosition, { percentage: 0.4, tolerance: 0.5 }, writer(IPHONE), context(isMarkedRead)),
    ).resolves.toBe(false);
    await expect(refusesStaleBackMove(logger, ipadPosition, iphoneResume, writer(IPHONE), context(isMarkedRead))).resolves.toBe(true);
    expect(isMarkedRead).toHaveBeenCalledOnce();
  });

  it('still refuses a move to the start of a book nobody finished', async () => {
    const isMarkedRead = vi.fn<() => Promise<boolean>>().mockResolvedValue(false);
    await expect(refusesStaleBackMove(logger, ipadPosition, { percentage: 0, tolerance: 0.5 }, writer(IPHONE), context(isMarkedRead))).resolves.toBe(
      true,
    );
  });
});

describe('stored halves of a row', () => {
  const opened = new Date('2026-12-24T20:00:00Z');
  const narratedSince = new Date('2026-12-24T20:05:00Z');
  const row = {
    percentage: 69.5,
    cfi: null,
    narrationPercentage: 69.6,
    textWrittenBy: 'session:1',
    narrationWrittenBy: 'session:2',
    updatedAt: narratedSince,
    textUpdatedAt: opened,
    narrationUpdatedAt: narratedSince,
  };
  const reader = { writtenBy: 'session:2', seenAt: opened };

  it('lets a reader turn back from the page it opened at after its own narration saved', () => {
    expect(isStaleBackMove(storedTextPosition(row), { percentage: 65.2, tolerance: 0.5 }, reader)).toBe(false);
  });

  it('lets a reader take narration back after its own page turn saved', () => {
    const turned = { ...row, textUpdatedAt: narratedSince, narrationUpdatedAt: opened, textWrittenBy: 'session:2', narrationWrittenBy: 'session:1' };

    expect(isStaleBackMove(storedNarrationPosition(turned), { percentage: 65.2, tolerance: 0.5 }, reader)).toBe(false);
  });

  it('still refuses a page back from one another device saved since', () => {
    expect(isStaleBackMove(storedTextPosition({ ...row, textUpdatedAt: narratedSince }), { percentage: 65.2, tolerance: 0.5 }, reader)).toBe(true);
  });

  it('judges a half without its own stamp by the row', () => {
    expect(isStaleBackMove(storedTextPosition({ ...row, textUpdatedAt: null }), { percentage: 65.2, tolerance: 0.5 }, reader)).toBe(true);
  });
});
