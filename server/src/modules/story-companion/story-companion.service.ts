import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  isAudioFormat,
  type CompanionBookOverview,
  type CompanionCut,
  type CompanionEntityDetail,
  type CompanionEntityPage,
  type CompanionEntry,
  type CompanionPositionRequest,
  type CompanionState,
  type ReadStatus,
  type StoryGuidePayloadV1,
  type StoryGuideStatus,
} from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { StoryGuidesService } from '../story-guides/story-guides.service';
import { CompanionPositionService } from './companion-position.service';
import { cutGuide, entityDetail, entityPage, guideOverview, type CutGuide, type EntityPageQuery } from './cut/companion-cut';
import { StoryCompanionRepository } from './story-companion.repository';

const GUIDE_FORMATS = [1];

interface BookGuide {
  status: StoryGuideStatus;
  state: CompanionState;
  cut: CompanionCut;
  guide: StoryGuidePayloadV1 | null;
}

function limitOf(cut: CompanionCut): number {
  if (cut.kind === 'whole') return Number.POSITIVE_INFINITY;
  return cut.kind === 'section' ? cut.s : -1;
}

/**
 * Constellations for one book: its story guide, cut on the server at where the reader is. The guide
 * is read whole for each request and cut before anything leaves this service.
 */
@Injectable()
export class StoryCompanionService {
  constructor(
    private readonly guides: StoryGuidesService,
    private readonly positions: CompanionPositionService,
    private readonly repository: StoryCompanionRepository,
  ) {}

  /** What a book's link shows. It never reads the guide. */
  async entry(bookId: number, user: RequestUser): Promise<CompanionEntry> {
    const { status } = await this.guides.status(bookId, undefined, user);
    const [state, cut] = await Promise.all([this.stateOf(bookId, status), this.positions.cutFor(user.id, bookId, status.textKey)]);
    return { bookId, state, cut, canManage: status.canManage };
  }

  async overview(bookId: number, fileId: number | undefined, user: RequestUser): Promise<CompanionBookOverview> {
    const book = await this.load(bookId, fileId, user);
    const seen = book.guide ? guideOverview(cutGuide(book.guide, limitOf(book.cut))) : null;
    return {
      bookId,
      title: await this.repository.bookTitle(bookId),
      fileId: book.status.fileId,
      state: book.state,
      cut: book.cut,
      language: seen?.language ?? null,
      canManage: book.status.canManage,
      coverage: book.guide ? book.guide.coverage : null,
      fromCopy: book.status.guide?.origin === 'copy',
      sections: seen?.sections ?? [],
      kinds: seen?.kinds ?? {},
      summaries: seen?.summaries ?? [],
      mattered: seen?.mattered ?? [],
    };
  }

  async entities(bookId: number, fileId: number | undefined, query: EntityPageQuery, user: RequestUser): Promise<CompanionEntityPage> {
    const cut = await this.cutOf(bookId, fileId, user);
    return cut ? entityPage(cut, query) : { items: [], total: 0, nextCursor: null };
  }

  async entity(bookId: number, fileId: number | undefined, id: string, user: RequestUser): Promise<CompanionEntityDetail> {
    const cut = await this.cutOf(bookId, fileId, user);
    const detail = cut ? entityDetail(cut, id) : null;
    if (!detail) throw new NotFoundException('Entity not found');
    return detail;
  }

  /** Sets where she is, or goes back to what her reading says. A section must be one of the guide's. */
  async setPosition(bookId: number, request: CompanionPositionRequest, user: RequestUser): Promise<CompanionEntry> {
    if (request.mode === 'clear') {
      await this.guides.status(bookId, request.fileId, user);
      await this.repository.clearOverride(user.id, bookId);
      return await this.entry(bookId, user);
    }
    const { status, guide } = await this.load(bookId, request.fileId, user);
    if (!guide || !status.textKey) throw new BadRequestException('No guide to set a place in');
    if (request.mode === 'whole') {
      await this.repository.setOverride(user.id, bookId, status.textKey, { whole: true }, await this.statusOf(user.id, bookId));
    } else {
      const s = request.s;
      if (s === undefined || !guide.sections.some((section) => section.s === s)) throw new BadRequestException('Unknown section');
      await this.repository.setOverride(user.id, bookId, status.textKey, { whole: false, s }, await this.statusOf(user.id, bookId));
    }
    return await this.entry(bookId, user);
  }

  private async statusOf(userId: number, bookId: number): Promise<ReadStatus | null> {
    return (await this.repository.readStatus(userId, bookId))?.status ?? null;
  }

  private async cutOf(bookId: number, fileId: number | undefined, user: RequestUser): Promise<CutGuide | null> {
    const book = await this.load(bookId, fileId, user);
    return book.guide ? cutGuide(book.guide, limitOf(book.cut)) : null;
  }

  private async load(bookId: number, fileId: number | undefined, user: RequestUser): Promise<BookGuide> {
    const { status } = await this.guides.status(bookId, fileId, user);
    const cut = await this.positions.cutFor(user.id, bookId, status.textKey);
    let state = await this.stateOf(bookId, status);
    let guide: StoryGuidePayloadV1 | null = null;
    if (state === 'ready' && status.fileId !== null) {
      const content = await this.guides.content(status.fileId, GUIDE_FORMATS, user);
      if (content.kind === 'found') guide = content.body as StoryGuidePayloadV1;
      else state = 'no-guide';
    }
    return { status, state, cut, guide };
  }

  private async stateOf(bookId: number, status: StoryGuideStatus): Promise<CompanionState> {
    if (status.fileId === null) {
      const formats = await this.repository.contentFormats(bookId);
      return formats.length > 0 && formats.every(isAudioFormat) ? 'audio-only' : 'no-text';
    }
    if (status.guide) return 'ready';
    if (status.job && status.job.state !== 'failed') return 'building';
    if (status.textKey === null || (!status.build.allowed && status.build.reason === 'checking')) return 'preparing';
    return 'no-guide';
  }
}
