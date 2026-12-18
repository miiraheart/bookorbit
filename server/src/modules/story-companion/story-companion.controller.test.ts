import { ConflictException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { StoryGuideStatus } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { StoryGuidesService } from '../story-guides/story-guides.service';
import { CompanionPositionRepository } from '../companion-position/companion-position.repository';
import { CompanionPositionService } from '../companion-position/companion-position.service';
import { companionEntityId } from './cut/companion-cut';
import { StoryCompanionController } from './story-companion.controller';
import { StoryCompanionRepository } from './story-companion.repository';
import { StoryCompanionService } from './story-companion.service';
import { CUT_AT, PLANTED, PLANTED_GUIDE } from './test-fixtures/planted-guide';

const user = { id: 5 } as RequestUser;
const BOOK = 7;

const readyStatus: StoryGuideStatus = {
  fileId: 70,
  textKey: PLANTED_GUIDE.textKey,
  canManage: false,
  build: { allowed: true },
  guide: { builtAt: PLANTED_GUIDE.builtAt, coverage: 1, format: 1, outdated: false, modelsChanged: false },
  job: null,
};

interface ReaderPlace {
  cfi: string;
  confirmedS?: number;
}

async function setup(override: { s: number; textKey?: string } | null, status: StoryGuideStatus = readyStatus, reader: ReaderPlace | null = null) {
  const guides = {
    status: vi.fn().mockResolvedValue({ status, etag: '"x"' }),
    content: vi.fn().mockResolvedValue({ kind: 'found', body: structuredClone(PLANTED_GUIDE), etag: '"g"' }),
  };
  const repository = {
    contentFormats: vi.fn().mockResolvedValue(['m4b', 'mp3']),
    bookTitle: vi.fn().mockResolvedValue('A Planted Tale'),
  };
  const positions = {
    readStatus: vi.fn().mockResolvedValue({ status: 'reading', origin: 'bookorbit' }),
    position: vi.fn().mockResolvedValue({
      userId: user.id,
      bookId: BOOK,
      textKey: override?.textKey ?? PLANTED_GUIDE.textKey,
      overrideS: override?.s ?? null,
      overrideWhole: false,
      overrideSetAt: override ? new Date('2026-12-02') : null,
      confirmedS: reader?.confirmedS ?? null,
      confirmedAt: reader?.confirmedS === undefined ? null : new Date('2026-12-01'),
      pendingJumpS: 3,
      refusedJumpS: null,
    }),
    progress: vi
      .fn()
      .mockResolvedValue(
        reader ? { percentage: 50, cfi: reader.cfi, textUpdatedAt: new Date('2026-12-03'), narrationSection: null, narrationUpdatedAt: null } : null,
      ),
    fileText: vi.fn().mockResolvedValue({
      textKey: PLANTED_GUIDE.textKey,
      story: PLANTED_GUIDE.sections.map((section) => ({ s: section.s, chars: section.chars })),
    }),
    readingSeconds: vi.fn().mockResolvedValue(0),
    confirm: vi.fn().mockResolvedValue(undefined),
    setPending: vi.fn().mockResolvedValue(undefined),
    refusePending: vi.fn().mockResolvedValue(undefined),
    setOverride: vi.fn().mockResolvedValue(undefined),
    clearOverride: vi.fn().mockResolvedValue(undefined),
  };
  const module = await Test.createTestingModule({
    controllers: [StoryCompanionController],
    providers: [
      StoryCompanionService,
      CompanionPositionService,
      { provide: StoryGuidesService, useValue: guides },
      { provide: StoryCompanionRepository, useValue: repository },
      { provide: CompanionPositionRepository, useValue: positions },
    ],
  }).compile();
  return { controller: module.get(StoryCompanionController), guides, repository, positions };
}

async function caught(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    return null;
  } catch (error) {
    return error instanceof NotFoundException ? error.getResponse() : error;
  }
}

function planted(value: unknown): string[] {
  const json = JSON.stringify(value);
  return [...PLANTED, '"fixed"', '"count"', '"h"', '"chars"', '"key"', 'queen-ysolde', 'the-stranger'].filter((text) => json.includes(text));
}

describe('StoryCompanionController', () => {
  it('sends no planted string past the cut on any route', async () => {
    const { controller } = await setup({ s: CUT_AT });
    const sent: unknown[] = [];
    sent.push(await controller.entry(BOOK, user));
    sent.push(await controller.overview(BOOK, {}, user));
    for (const sort of ['weight', 'name'] as const) {
      const page = await controller.entities(BOOK, { sort }, user);
      sent.push(page);
      for (const item of page.items) sent.push(await controller.entity(BOOK, item.id, {}, user));
    }
    for (const kind of ['character', 'place', 'group', 'event', 'object', 'idea'] as const)
      sent.push(await controller.entities(BOOK, { kind }, user));
    sent.push(await controller.setPosition(BOOK, { mode: 'section', s: CUT_AT }, user));
    for (const key of PLANTED_GUIDE.entities.flatMap((entity) => [entity.key, ...entity.joins.map((join) => join.key)])) {
      sent.push(await caught(controller.entity(BOOK, companionEntityId(PLANTED_GUIDE.textKey, key), {}, user)));
    }
    expect(planted(sent)).toEqual([]);
  });

  it('says how much of the book the guide covers, and when it came from another copy', async () => {
    const { controller } = await setup({ s: CUT_AT }, { ...readyStatus, guide: { ...readyStatus.guide!, origin: 'copy' } });
    const overview = await controller.overview(BOOK, {}, user);
    expect(overview.coverage).toBe(1);
    expect(overview.fromCopy).toBe(true);
    expect((await (await setup({ s: CUT_AT })).controller.overview(BOOK, {}, user)).fromCopy).toBe(false);
  });

  it('sends nothing past a reader position, and names a pending jump by number only', async () => {
    const { controller } = await setup(null, readyStatus, { cfi: 'epubcfi(/6/10!/4/2/1:0)', confirmedS: 1 });
    const sent: unknown[] = [await controller.entry(BOOK, user), await controller.overview(BOOK, {}, user)];
    const page = await controller.entities(BOOK, {}, user);
    sent.push(page);
    for (const item of page.items) sent.push(await controller.entity(BOOK, item.id, {}, user));
    const overview = sent[1] as Awaited<ReturnType<StoryCompanionController['overview']>>;
    expect(overview.cut).toEqual({ kind: 'section', s: 1, reason: 'reader-position' });
    expect(overview.pendingJump).toEqual({ s: 3, number: 3 });
    expect(planted(sent)).toEqual([]);
  });

  it('settles only the jump she was shown', async () => {
    const { controller, positions } = await setup(null);
    await controller.setPosition(BOOK, { mode: 'accept-jump', s: 3 }, user);
    expect(positions.confirm).toHaveBeenCalledWith(user.id, BOOK, PLANTED_GUIDE.textKey, 3);
    await controller.setPosition(BOOK, { mode: 'refuse-jump', s: 3 }, user);
    expect(positions.refusePending).toHaveBeenCalledWith(user.id, BOOK, PLANTED_GUIDE.textKey, 3);
    await expect(controller.setPosition(BOOK, { mode: 'accept-jump', s: 4 }, user)).rejects.toBeInstanceOf(ConflictException);
    await expect(controller.setPosition(BOOK, { mode: 'accept-jump' }, user)).rejects.toThrow('Unknown section');
    expect(positions.confirm).toHaveBeenCalledTimes(1);
  });

  it('opens nothing from a place kept for another text of the book', async () => {
    const { controller } = await setup({ s: 4, textKey: 'another-text' });
    const overview = await controller.overview(BOOK, {}, user);
    expect(overview.cut).toEqual({ kind: 'none', reason: 'position-unknown' });
    expect((await controller.entities(BOOK, {}, user)).total).toBe(0);
  });

  it('counts only what is met at the cut', async () => {
    const { controller } = await setup({ s: CUT_AT });
    const overview = await controller.overview(BOOK, {}, user);
    expect(overview.kinds).toEqual({ character: 3, place: 1 });
    expect(overview.mattered.map((person) => person.name)).toEqual(['Arin', 'the wanderer', 'the stranger']);
    expect((await controller.entities(BOOK, {}, user)).total).toBe(4);
    expect((await controller.entities(BOOK, { kind: 'character' }, user)).total).toBe(3);
  });

  it('answers an entity met later exactly like an unknown id', async () => {
    const { controller } = await setup({ s: CUT_AT });
    const later = await caught(controller.entity(BOOK, companionEntityId(PLANTED_GUIDE.textKey, 'mirelle'), {}, user));
    const unknown = await caught(controller.entity(BOOK, 'no-such-id', {}, user));
    expect(later).toEqual(unknown);
  });

  it('opens nothing while her place is unknown', async () => {
    const { controller } = await setup(null);
    const overview = await controller.overview(BOOK, {}, user);
    expect(overview.cut).toEqual({ kind: 'none', reason: 'position-unknown' });
    expect(overview.summaries).toEqual([]);
    expect(overview.sections.every((section) => section.title === undefined)).toBe(true);
    expect((await controller.entities(BOOK, {}, user)).total).toBe(0);
  });

  it('refuses a section the guide does not have, and stores a known one', async () => {
    const { controller, positions } = await setup(null);
    await expect(controller.setPosition(BOOK, { mode: 'section', s: 99 }, user)).rejects.toThrow('Unknown section');
    await controller.setPosition(BOOK, { mode: 'section', s: 3 }, user);
    expect(positions.setOverride).toHaveBeenCalledWith(user.id, BOOK, PLANTED_GUIDE.textKey, { whole: false, s: 3 }, 'reading');
    await controller.setPosition(BOOK, { mode: 'whole' }, user);
    expect(positions.setOverride).toHaveBeenCalledWith(user.id, BOOK, PLANTED_GUIDE.textKey, { whole: true }, 'reading');
    await controller.setPosition(BOOK, { mode: 'clear' }, user);
    expect(positions.clearOverride).toHaveBeenCalledWith(user.id, BOOK);
  });

  it('says a book has only audio, without reading any guide', async () => {
    const { controller, guides } = await setup(null, { ...readyStatus, fileId: null, textKey: null, guide: null, build: { allowed: false } });
    expect((await controller.entry(BOOK, user)).state).toBe('audio-only');
    expect((await controller.overview(BOOK, {}, user)).state).toBe('audio-only');
    expect(guides.content).not.toHaveBeenCalled();
  });

  it.each([
    [{ guide: null, job: null }, 'no-guide'],
    [{ guide: null, job: { kind: 'build', state: 'running' } }, 'building'],
    [{ guide: null, job: { kind: 'build', state: 'failed' } }, 'no-guide'],
    [{ guide: null, job: null, textKey: null }, 'preparing'],
  ] as const)('tells the state %o as %s', async (change, state) => {
    const { controller } = await setup(null, { ...readyStatus, ...change } as StoryGuideStatus);
    expect((await controller.entry(BOOK, user)).state).toBe(state);
  });
});
