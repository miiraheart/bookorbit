import type { CompanionPositionRow } from '../../db/schema';
import { CompanionPositionService } from './companion-position.service';
import type { CompanionReadStatus, StoryCompanionRepository } from './story-companion.repository';

const EARLIER = new Date('2026-12-01T00:00:00Z');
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
    expect(await service({ status: 'want_to_read', origin: null }, null).cutFor(1, 7, TEXT)).toEqual({
      kind: 'none',
      reason: 'not-started',
    });
  });

  it('opens nothing while she reads and her place is not known', async () => {
    expect(await service({ status: 'reading', origin: 'bookorbit' }, null).cutFor(1, 7, TEXT)).toEqual({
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
      expect(await service({ status, origin }, null).cutFor(1, 7, TEXT)).toEqual({ kind: 'whole', reason });
    }
  });

  it('keeps where she said she is over any finish until it is cleared', async () => {
    for (const origin of ['kobo', 'koreader', 'bookorbit', 'hardcover', 'manual'] as const) {
      expect(await service({ status: 'read', origin }, { overrideS: 4 }).cutFor(1, 7, TEXT)).toEqual({ kind: 'section', s: 4, reason: 'set-by-you' });
    }
    expect(await service(null, { overrideWhole: true }).cutFor(1, 7, TEXT)).toEqual({ kind: 'whole', reason: 'set-by-you' });
  });

  it('ignores a place set against another text of the book', async () => {
    const reading = { status: 'reading' as const, origin: 'bookorbit' as const };
    expect(await service(reading, { overrideS: 4, overrideSetAt: EARLIER }).cutFor(1, 7, 'text-b')).toEqual({
      kind: 'none',
      reason: 'position-unknown',
    });
    expect(await service(reading, { overrideS: 4, overrideSetAt: EARLIER }).cutFor(1, 7, null)).toEqual({ kind: 'none', reason: 'position-unknown' });
  });

  it('keeps where she said she is while she reads', async () => {
    const reading = { status: 'reading' as const, origin: 'bookorbit' as const };
    expect(await service(reading, { overrideS: 2, overrideSetAt: EARLIER }).cutFor(1, 7, TEXT)).toEqual({
      kind: 'section',
      s: 2,
      reason: 'set-by-you',
    });
  });
});
