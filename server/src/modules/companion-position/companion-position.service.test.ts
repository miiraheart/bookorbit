import type { CompanionPositionRow } from '../../db/schema';
import type { CompanionFileProgress, CompanionPositionRepository, CompanionReadStatus } from './companion-position.repository';
import { CompanionPositionService, SECONDS_PER_SECTION } from './companion-position.service';

const EARLIER = new Date('2026-12-01T00:00:00Z');
const LATER = new Date('2026-12-10T00:00:00Z');
const STORY = [3, 4, 5, 6, 7, 8];
const FILE = 70;

interface Setup {
  status?: CompanionReadStatus | null;
  row?: Partial<CompanionPositionRow> | null;
  progress?: Partial<CompanionFileProgress> | null;
  seconds?: number;
  story?: number[];
}

function setup({ status = null, row = null, progress = null, seconds = 0, story = STORY }: Setup) {
  const repository = {
    readStatus: vi.fn().mockResolvedValue(status),
    position: vi.fn().mockResolvedValue(
      row
        ? {
            userId: 1,
            bookId: 7,
            overrideS: null,
            overrideWhole: false,
            overrideSetAt: null,
            confirmedS: null,
            confirmedAt: null,
            pendingJumpS: null,
            refusedJumpS: null,
            ...row,
          }
        : null,
    ),
    progress: vi
      .fn()
      .mockResolvedValue(
        progress ? { percentage: 40, cfi: null, textUpdatedAt: EARLIER, narrationSection: null, narrationUpdatedAt: null, ...progress } : null,
      ),
    storySections: vi.fn().mockResolvedValue(story),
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
      expect((await setup({ status: { status, finishedAt: EARLIER, origin } }).service.cutFor(1, 7, FILE)).cut).toEqual({ kind: 'whole', reason });
    }
  });

  it('uses where she said she is, until a read finishes on a later day', async () => {
    const said = { overrideS: 4, overrideSetAt: EARLIER };
    expect((await setup({ status: { status: 'read', finishedAt: null, origin: 'kobo' }, row: said }).service.cutFor(1, 7, FILE)).cut).toEqual({
      kind: 'section',
      s: 4,
      reason: 'set-by-you',
    });
    expect((await setup({ status: { status: 'read', finishedAt: LATER, origin: 'manual' }, row: said }).service.cutFor(1, 7, FILE)).cut).toEqual({
      kind: 'whole',
      reason: 'marked-read',
    });
  });

  it('opens up to the last section finished before her reader position, and confirms it', async () => {
    const { service, repository } = setup({ status: { status: 'reading', finishedAt: null, origin: 'kobo' }, progress: { cfi: cfiIn(4) } });
    expect(await service.cutFor(1, 7, FILE)).toEqual({ cut: { kind: 'section', s: 3, reason: 'reader-position' }, pendingJump: null });
    expect(repository.confirm).toHaveBeenCalledWith(1, 7, 3);
  });

  it('opens nothing in the first story section', async () => {
    const { service } = setup({ progress: { cfi: cfiIn(3) } });
    expect((await service.cutFor(1, 7, FILE)).cut).toEqual({ kind: 'none', reason: 'reader-position' });
  });

  it('counts back matter as the last story section, never as the whole book', async () => {
    const { service } = setup({ row: { confirmedS: 7, confirmedAt: EARLIER }, progress: { cfi: cfiIn(11) } });
    expect((await service.cutFor(1, 7, FILE)).cut).toEqual({ kind: 'section', s: 8, reason: 'reader-position' });
  });

  it('follows the narration when it moved after the text', async () => {
    const { service } = setup({
      progress: { cfi: cfiIn(4), textUpdatedAt: EARLIER, narrationSection: 5, narrationUpdatedAt: LATER },
      seconds: SECONDS_PER_SECTION * 5,
    });
    expect((await service.cutFor(1, 7, FILE)).cut).toEqual({ kind: 'section', s: 4, reason: 'reader-position' });
  });

  it('opens nothing from a percentage alone', async () => {
    const { service } = setup({ status: { status: 'reading', finishedAt: null, origin: 'kobo' }, progress: { cfi: null, percentage: 60 } });
    expect((await service.cutFor(1, 7, FILE)).cut).toEqual({ kind: 'none', reason: 'percentage-only' });
  });

  it('asks before a big jump with little reading logged, and keeps the confirmed place meanwhile', async () => {
    const { service, repository } = setup({ row: { confirmedS: 3, confirmedAt: EARLIER }, progress: { cfi: cfiIn(8) }, seconds: 30 });
    expect(await service.cutFor(1, 7, FILE)).toEqual({ cut: { kind: 'section', s: 3, reason: 'reader-position' }, pendingJump: { s: 7, number: 5 } });
    expect(repository.setPending).toHaveBeenCalledWith(1, 7, 7);
    expect(repository.confirm).not.toHaveBeenCalled();
    expect(repository.readingSeconds).toHaveBeenCalledWith(1, FILE, EARLIER);
  });

  it('follows a big jump when enough reading was logged since the last confirmed place', async () => {
    const { service, repository } = setup({
      row: { confirmedS: 3, confirmedAt: EARLIER },
      progress: { cfi: cfiIn(8) },
      seconds: SECONDS_PER_SECTION * 3,
    });
    expect((await service.cutFor(1, 7, FILE)).cut).toEqual({ kind: 'section', s: 7, reason: 'reader-position' });
    expect(repository.confirm).toHaveBeenCalledWith(1, 7, 7);
  });

  it('does not ask again about a jump she refused', async () => {
    const { service, repository } = setup({ row: { confirmedS: 3, confirmedAt: EARLIER, refusedJumpS: 7 }, progress: { cfi: cfiIn(8) } });
    expect(await service.cutFor(1, 7, FILE)).toEqual({ cut: { kind: 'section', s: 3, reason: 'reader-position' }, pendingJump: null });
    expect(repository.setPending).not.toHaveBeenCalled();
  });

  it('never moves back when her reader goes back', async () => {
    const { service, repository } = setup({ row: { confirmedS: 6, confirmedAt: EARLIER }, progress: { cfi: cfiIn(4) } });
    expect((await service.cutFor(1, 7, FILE)).cut).toEqual({ kind: 'section', s: 6, reason: 'reader-position' });
    expect(repository.confirm).not.toHaveBeenCalled();
  });

  it('writes nothing when only looking', async () => {
    const { service, repository } = setup({ progress: { cfi: cfiIn(8) }, seconds: 0 });
    expect((await service.cutFor(1, 7, FILE, { settle: false })).pendingJump).toEqual({ s: 7, number: 5 });
    expect(repository.setPending).not.toHaveBeenCalled();
    expect(repository.confirm).not.toHaveBeenCalled();
  });

  it('settles a pending jump either way', async () => {
    const yes = setup({ row: { confirmedS: 3, confirmedAt: EARLIER, pendingJumpS: 7 } });
    await yes.service.answerJump(1, 7, true);
    expect(yes.repository.confirm).toHaveBeenCalledWith(1, 7, 7);
    const no = setup({ row: { confirmedS: 3, confirmedAt: EARLIER, pendingJumpS: 7 } });
    await no.service.answerJump(1, 7, false);
    expect(no.repository.refusePending).toHaveBeenCalledWith(1, 7, 7);
  });
});
