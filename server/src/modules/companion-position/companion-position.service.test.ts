import { ConflictException } from '@nestjs/common';

import type { CompanionPositionRow } from '../../db/schema';
import type { CompanionFileProgress, CompanionPositionRepository, CompanionReadStatus } from './companion-position.repository';
import { CompanionPositionService, READING_CHARS_PER_SECOND } from './companion-position.service';

const EARLIER = new Date('2026-12-01T00:00:00Z');
const LATER = new Date('2026-12-10T00:00:00Z');
const TEXT = 'text-a';
const FILE = 70;
/** Story sections at spine 3 to 62, 30,000 characters each, like a long fantasy chapter. */
const STORY = Array.from({ length: 60 }, (_, index) => ({ s: index + 3, chars: 30_000 }));
const SECTION_SECONDS = 30_000 / READING_CHARS_PER_SECOND;

interface Setup {
  status?: CompanionReadStatus | null;
  row?: Partial<CompanionPositionRow> | null;
  progress?: Partial<CompanionFileProgress> | null;
  seconds?: number;
  story?: { s: number; chars: number }[];
}

function setup({ status = null, row = null, progress = null, seconds = 0, story = STORY }: Setup) {
  const repository = {
    readStatus: vi.fn().mockResolvedValue(status),
    position: vi.fn().mockResolvedValue(
      row
        ? {
            userId: 1,
            bookId: 7,
            textKey: TEXT,
            overrideS: null,
            overrideWhole: false,
            overrideSetAt: null,
            overrideStatus: null,
            confirmedS: null,
            confirmedAt: null,
            pendingJumpS: null,
            refusedJumpS: null,
            ...row,
          }
        : null,
    ),
    fileText: vi.fn().mockResolvedValue({ textKey: TEXT, story }),
    progress: vi
      .fn()
      .mockResolvedValue(
        progress ? { percentage: 40, cfi: null, textUpdatedAt: EARLIER, narrationSection: null, narrationUpdatedAt: null, ...progress } : null,
      ),
    readingSeconds: vi.fn().mockResolvedValue(seconds),
    confirm: vi.fn(),
    setPending: vi.fn(),
    refusePending: vi.fn(),
    setOverride: vi.fn(),
    clearOverride: vi.fn(),
  };
  return { repository, service: new CompanionPositionService(repository as unknown as CompanionPositionRepository) };
}

const cfiIn = (spine: number) => `epubcfi(/6/${(spine + 1) * 2}!/4/2/1:0)`;
const reading = { status: 'reading' as const, origin: 'kobo' as const };

describe('CompanionPositionService', () => {
  it('opens nothing for a book she has not started', async () => {
    expect((await setup({}).service.cutFor(1, 7, FILE)).cut).toEqual({ kind: 'none', reason: 'not-started' });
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
      expect((await setup({ status: { status, origin } }).service.cutFor(1, 7, FILE)).cut).toEqual({ kind: 'whole', reason });
    }
  });

  it('keeps where she said she is over a finish her reader marked', async () => {
    for (const origin of ['kobo', 'koreader', 'bookorbit'] as const) {
      const said = { overrideS: 4, overrideSetAt: EARLIER, overrideStatus: 'reading' as const };
      expect((await setup({ status: { status: 'read', origin }, row: said }).service.cutFor(1, 7, FILE)).cut).toEqual({
        kind: 'section',
        s: 4,
        reason: 'set-by-you',
      });
    }
  });

  it('keeps where she said she is over a read imported later', async () => {
    const said = { overrideS: 4, overrideSetAt: EARLIER, overrideStatus: 'reading' as const };
    expect((await setup({ status: { status: 'read', origin: 'hardcover' }, row: said }).service.cutFor(1, 7, FILE)).cut).toEqual({
      kind: 'section',
      s: 4,
      reason: 'set-by-you',
    });
  });

  it('opens the whole book once she marks it read herself after setting her place', async () => {
    for (const before of ['reading', 'want_to_read', null] as const) {
      const said = { overrideS: 4, overrideSetAt: EARLIER, overrideStatus: before };
      expect((await setup({ status: { status: 'read', origin: 'manual' }, row: said }).service.cutFor(1, 7, FILE)).cut).toEqual({
        kind: 'whole',
        reason: 'marked-read',
      });
    }
  });

  it('keeps a place she set on a book already finished, whatever is edited since', async () => {
    for (const before of ['read', 'skimmed', 'rereading'] as const) {
      const said = { overrideS: 4, overrideSetAt: EARLIER, overrideStatus: before };
      expect((await setup({ status: { status: 'read', origin: 'manual' }, row: said }).service.cutFor(1, 7, FILE)).cut).toEqual({
        kind: 'section',
        s: 4,
        reason: 'set-by-you',
      });
    }
  });

  it('records her read status with the place she sets', async () => {
    const { service, repository } = setup({ status: { status: 'reading', origin: 'kobo' } });
    await service.setOverride(1, 7, TEXT, { whole: false, s: 4 });
    expect(repository.setOverride).toHaveBeenCalledWith(1, 7, TEXT, { whole: false, s: 4 }, 'reading');
  });

  it('ignores everything kept for another text of the book', async () => {
    const { service, repository } = setup({
      status: reading,
      row: { textKey: 'text-b', overrideS: 40, overrideSetAt: EARLIER, confirmedS: 50, confirmedAt: EARLIER },
    });
    expect(await service.cutFor(1, 7, FILE)).toEqual({ cut: { kind: 'none', reason: 'position-unknown' }, pendingJump: null });
    repository.progress.mockResolvedValue({
      percentage: 10,
      cfi: cfiIn(4),
      textUpdatedAt: EARLIER,
      narrationSection: null,
      narrationUpdatedAt: null,
    });
    expect((await service.cutFor(1, 7, FILE)).cut).toEqual({ kind: 'section', s: 3, reason: 'reader-position' });
    expect(repository.confirm).toHaveBeenCalledWith(1, 7, TEXT, 3);
  });

  it('opens up to the last section finished before her reader position, one section at a time', async () => {
    const { service, repository } = setup({ row: { confirmedS: 3, confirmedAt: EARLIER }, progress: { cfi: cfiIn(5) } });
    expect(await service.cutFor(1, 7, FILE)).toEqual({ cut: { kind: 'section', s: 4, reason: 'reader-position' }, pendingJump: null });
    expect(repository.confirm).toHaveBeenCalledWith(1, 7, TEXT, 4);
    expect(repository.readingSeconds).not.toHaveBeenCalled();
  });

  it('opens nothing in the first story section, and writes nothing', async () => {
    const { service, repository } = setup({ progress: { cfi: cfiIn(3) } });
    expect((await service.cutFor(1, 7, FILE)).cut).toEqual({ kind: 'none', reason: 'reader-position' });
    expect(repository.setPending).not.toHaveBeenCalled();
    expect(repository.confirm).not.toHaveBeenCalled();
  });

  it('asks before a far jump on an hour of reading: a peek at chapter 40 after reading chapters 11 to 13', async () => {
    const { service, repository } = setup({ row: { confirmedS: 13, confirmedAt: EARLIER }, progress: { cfi: cfiIn(43) }, seconds: 70 * 60 });
    expect(await service.cutFor(1, 7, FILE)).toEqual({
      cut: { kind: 'section', s: 13, reason: 'reader-position' },
      pendingJump: { s: 42, number: 40 },
    });
    expect(repository.confirm).not.toHaveBeenCalled();
    expect(repository.setPending).toHaveBeenCalledWith(1, 7, TEXT, 42);
    expect(repository.readingSeconds).toHaveBeenCalledWith(1, FILE, EARLIER);
  });

  it('follows a jump when the reading since the last confirmed place covers the sections skipped', async () => {
    const skipped = 2;
    const { service, repository } = setup({
      row: { confirmedS: 13, confirmedAt: EARLIER },
      progress: { cfi: cfiIn(17) },
      seconds: SECTION_SECONDS * skipped,
    });
    expect((await service.cutFor(1, 7, FILE)).cut).toEqual({ kind: 'section', s: 16, reason: 'reader-position' });
    expect(repository.confirm).toHaveBeenCalledWith(1, 7, TEXT, 16);
    const short = setup({ row: { confirmedS: 13, confirmedAt: EARLIER }, progress: { cfi: cfiIn(17) }, seconds: SECTION_SECONDS * skipped - 1 });
    expect((await short.service.cutFor(1, 7, FILE)).pendingJump).toEqual({ s: 16, number: 14 });
  });

  it('asks the first time her reader is past the first sections, whatever reading was logged', async () => {
    const { service, repository } = setup({ progress: { cfi: cfiIn(20) }, seconds: 100 * 3600 });
    expect(await service.cutFor(1, 7, FILE)).toEqual({ cut: { kind: 'none', reason: 'reader-position' }, pendingJump: { s: 19, number: 17 } });
    expect(repository.readingSeconds).not.toHaveBeenCalled();
  });

  it('asks before opening anything from the back matter, whatever reading was logged', async () => {
    const { service, repository } = setup({ row: { confirmedS: 60, confirmedAt: EARLIER }, progress: { cfi: cfiIn(70) }, seconds: 100 * 3600 });
    expect(await service.cutFor(1, 7, FILE)).toEqual({
      cut: { kind: 'section', s: 60, reason: 'reader-position' },
      pendingJump: { s: 62, number: 60 },
    });
    expect(repository.confirm).not.toHaveBeenCalled();
  });

  it('follows the narration when it moved after the text', async () => {
    const { service } = setup({
      row: { confirmedS: 3, confirmedAt: EARLIER },
      progress: { cfi: cfiIn(4), textUpdatedAt: EARLIER, narrationSection: 5, narrationUpdatedAt: LATER },
    });
    expect((await service.cutFor(1, 7, FILE)).cut).toEqual({ kind: 'section', s: 4, reason: 'reader-position' });
  });

  it('opens nothing from a percentage alone', async () => {
    const { service } = setup({ status: reading, progress: { cfi: null, percentage: 60 } });
    expect((await service.cutFor(1, 7, FILE)).cut).toEqual({ kind: 'none', reason: 'percentage-only' });
  });

  it('does not ask again about a jump she refused', async () => {
    const { service, repository } = setup({ row: { confirmedS: 13, confirmedAt: EARLIER, refusedJumpS: 42 }, progress: { cfi: cfiIn(43) } });
    expect(await service.cutFor(1, 7, FILE)).toEqual({ cut: { kind: 'section', s: 13, reason: 'reader-position' }, pendingJump: null });
    expect(repository.setPending).not.toHaveBeenCalled();
  });

  it('never moves back, and drops a waiting jump once her reader is back', async () => {
    const { service, repository } = setup({ row: { confirmedS: 13, confirmedAt: EARLIER, pendingJumpS: 42 }, progress: { cfi: cfiIn(12) } });
    expect(await service.cutFor(1, 7, FILE)).toEqual({ cut: { kind: 'section', s: 13, reason: 'reader-position' }, pendingJump: null });
    expect(repository.confirm).not.toHaveBeenCalled();
    expect(repository.setPending).toHaveBeenCalledWith(1, 7, TEXT, null);
  });

  it('writes nothing when only looking', async () => {
    const { service, repository } = setup({ row: { confirmedS: 13, confirmedAt: EARLIER, pendingJumpS: 42 }, progress: { cfi: cfiIn(12) } });
    await service.cutFor(1, 7, FILE, { settle: false });
    const far = setup({ row: { confirmedS: 13, confirmedAt: EARLIER }, progress: { cfi: cfiIn(43) } });
    expect((await far.service.cutFor(1, 7, FILE, { settle: false })).pendingJump).toEqual({ s: 42, number: 40 });
    for (const repo of [repository, far.repository]) {
      expect(repo.setPending).not.toHaveBeenCalled();
      expect(repo.confirm).not.toHaveBeenCalled();
    }
  });

  it('settles only the jump she was shown', async () => {
    const yes = setup({ row: { confirmedS: 13, confirmedAt: EARLIER, pendingJumpS: 15 } });
    await yes.service.answerJump(1, 7, TEXT, 15, true);
    expect(yes.repository.confirm).toHaveBeenCalledWith(1, 7, TEXT, 15);
    const no = setup({ row: { confirmedS: 13, confirmedAt: EARLIER, pendingJumpS: 15 } });
    await no.service.answerJump(1, 7, TEXT, 15, false);
    expect(no.repository.refusePending).toHaveBeenCalledWith(1, 7, TEXT, 15);
    const moved = setup({ row: { confirmedS: 13, confirmedAt: EARLIER, pendingJumpS: 42 } });
    await expect(moved.service.answerJump(1, 7, TEXT, 15, true)).rejects.toBeInstanceOf(ConflictException);
    const otherText = setup({ row: { textKey: 'text-b', pendingJumpS: 15 } });
    await expect(otherText.service.answerJump(1, 7, TEXT, 15, true)).rejects.toBeInstanceOf(ConflictException);
    for (const repo of [moved.repository, otherText.repository]) expect(repo.confirm).not.toHaveBeenCalled();
  });
});
