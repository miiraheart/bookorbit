import type { CompanionPositionRow } from '../../db/schema';
import { CompanionPositionService } from './companion-position.service';
import type { CompanionReadStatus, StoryCompanionRepository } from './story-companion.repository';

const EARLIER = new Date('2026-12-01T00:00:00Z');
const LATER = new Date('2026-12-10T00:00:00Z');
const TEXT = 'text-a';

function service(status: CompanionReadStatus | null, position: Partial<CompanionPositionRow> | null) {
  const repository = {
    readStatus: vi.fn().mockResolvedValue(status),
    position: vi
      .fn()
      .mockResolvedValue(
        position ? { userId: 1, bookId: 7, textKey: TEXT, overrideS: null, overrideWhole: false, overrideSetAt: EARLIER, ...position } : null,
      ),
  } as unknown as StoryCompanionRepository;
  return new CompanionPositionService(repository);
}

describe('CompanionPositionService', () => {
  it('opens nothing for a book she has not started', async () => {
    expect(await service(null, null).cutFor(1, 7, TEXT)).toEqual({ kind: 'none', reason: 'not-started' });
    expect(await service({ status: 'want_to_read', finishedAt: EARLIER, origin: null }, null).cutFor(1, 7, TEXT)).toEqual({
      kind: 'none',
      reason: 'not-started',
    });
  });

  it('opens nothing while she reads and her place is not known', async () => {
    expect(await service({ status: 'reading', finishedAt: EARLIER, origin: 'bookorbit' }, null).cutFor(1, 7, TEXT)).toEqual({
      kind: 'none',
      reason: 'position-unknown',
    });
  });

  it.each([
    ['manual', 'marked-read'],
    ['hardcover', 'imported-read'],
    ['migration', 'imported-read'],
    [null, 'imported-read'],
    ['bookorbit', 'finished-on-device'],
    ['kobo', 'finished-on-device'],
    ['koreader', 'finished-on-device'],
  ] as const)('opens a finished book whole, with the reason for origin %s', async (origin, reason) => {
    for (const status of ['read', 'skimmed', 'rereading'] as const) {
      expect(await service({ status, finishedAt: EARLIER, origin }, null).cutFor(1, 7, TEXT)).toEqual({ kind: 'whole', reason });
    }
  });

  it('uses where she said she is, even on a finished book', async () => {
    const finished = { status: 'read' as const, finishedAt: EARLIER, origin: 'kobo' as const };
    expect(await service(finished, { overrideS: 4, overrideSetAt: LATER }).cutFor(1, 7, TEXT)).toEqual({
      kind: 'section',
      s: 4,
      reason: 'set-by-you',
    });
    expect(await service(null, { overrideWhole: true, overrideSetAt: LATER }).cutFor(1, 7, TEXT)).toEqual({ kind: 'whole', reason: 'set-by-you' });
  });

  it('drops where she said she is once the book is marked finished after it', async () => {
    const finished = { status: 'read' as const, finishedAt: LATER, origin: 'manual' as const };
    expect(await service(finished, { overrideS: 4, overrideSetAt: EARLIER }).cutFor(1, 7, TEXT)).toEqual({ kind: 'whole', reason: 'marked-read' });
  });

  it('keeps where she said she is when the finish is older or has no date', async () => {
    expect(await service({ status: 'read', finishedAt: null, origin: 'kobo' }, { overrideS: 4, overrideSetAt: EARLIER }).cutFor(1, 7, TEXT)).toEqual({
      kind: 'section',
      s: 4,
      reason: 'set-by-you',
    });
    expect(await service({ status: 'read', finishedAt: EARLIER, origin: 'kobo' }, { overrideS: 4, overrideSetAt: LATER }).cutFor(1, 7, TEXT)).toEqual(
      {
        kind: 'section',
        s: 4,
        reason: 'set-by-you',
      },
    );
  });

  it('ignores a place set against another text of the book', async () => {
    const reading = { status: 'reading' as const, finishedAt: null, origin: 'bookorbit' as const };
    expect(await service(reading, { overrideS: 4, overrideSetAt: EARLIER }).cutFor(1, 7, 'text-b')).toEqual({
      kind: 'none',
      reason: 'position-unknown',
    });
    expect(await service(reading, { overrideS: 4, overrideSetAt: EARLIER }).cutFor(1, 7, null)).toEqual({ kind: 'none', reason: 'position-unknown' });
  });

  it('keeps where she said she is while she reads', async () => {
    const reading = { status: 'reading' as const, finishedAt: LATER, origin: 'bookorbit' as const };
    expect(await service(reading, { overrideS: 2, overrideSetAt: EARLIER }).cutFor(1, 7, TEXT)).toEqual({
      kind: 'section',
      s: 2,
      reason: 'set-by-you',
    });
  });
});
