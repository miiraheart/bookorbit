import { createHash } from 'node:crypto';

import { Injectable, NotFoundException } from '@nestjs/common';
import type { SeriesCatalogPage, SeriesCatalogSummary, SeriesSlot } from '@bookorbit/types';

import { hiddenLibrariesCacheKey, withoutHiddenLibraries } from '../../common/library-visibility/library-visibility';
import type { RequestUser } from '../../common/types/request-user';
import { LibraryService } from '../library/library.service';
import { SeriesService } from '../series/series.service';
import { WorkMatchService, workVisibilityFor, type WorkBook } from '../work-match/work-match.service';
import { SeriesCatalogPageQueryDto } from './dto/series-catalog-page.dto';
import { SeriesCatalogReadRepository, type SeriesMember } from './series-catalog-read.repository';
import type { SeriesOwnership } from './series-ownership';
import { SeriesOwnershipService } from './series-ownership.service';
import { SeriesSlotRequestsService } from './series-slot-requests.service';
import { buildSeriesTimeline, type TimelineSlot } from './series-timeline';

const DEFAULT_PAGE_SIZE = 50;
const CANDIDATES_SHOWN = 5;
/** How long the later pages of a list may reuse what its first page worked out. */
const LIST_KEPT_MS = 5 * 60_000;
const LISTS_KEPT = 100;

interface WorkedOutSeries {
  summary: SeriesCatalogSummary;
  slots: TimelineSlot[];
  order: string;
  books: Map<number, WorkBook>;
  inSeries: Set<number>;
  expiresAt: number;
}

/**
 * The full series as one reader sees it: every book the provider lists, with what they own, read and
 * miss worked out as it is asked and never stored. A copy counts wherever the reader can see it, so a
 * book filed outside the series, or in a library hidden from the Series page, is never called missing.
 */
@Injectable()
export class SeriesCatalogPageService {
  private readonly kept = new Map<string, WorkedOutSeries>();

  constructor(
    private readonly repo: SeriesCatalogReadRepository,
    private readonly libraries: LibraryService,
    private readonly copies: SeriesOwnershipService,
    private readonly works: WorkMatchService,
    private readonly series: SeriesService,
    private readonly slotRequests: SeriesSlotRequestsService,
  ) {}

  async page(user: RequestUser, seriesId: number, query: SeriesCatalogPageQueryDto): Promise<SeriesCatalogPage> {
    const page = query.page ?? 0;
    const size = query.size ?? DEFAULT_PAGE_SIZE;
    const libraryIds = await this.libraries.findAccessibleLibraryIds(user);
    const contentFilters = user.isSuperuser ? undefined : user.contentFilters;
    const key = JSON.stringify([user.id, seriesId, query.all === true, libraryIds, hiddenLibrariesCacheKey(user, 'series'), contentFilters]);
    const onPage = (slots: TimelineSlot[]) => slots.slice(page * size, (page + 1) * size);
    const kept = page > 0 ? this.kept.get(key) : undefined;
    const reusable = kept && kept.expiresAt > Date.now() && (await this.stillVisible(onPage(kept.slots), user, libraryIds));
    const list = reusable ? kept : await this.workOut(user, seriesId, libraryIds, query.all === true);
    this.keep(key, list);

    return {
      summary: list.summary,
      items: await this.withBooks(onPage(list.slots), user, seriesId, list, libraryIds),
      total: list.slots.length,
      order: list.order,
      page,
      size,
    };
  }

  private async workOut(user: RequestUser, seriesId: number, libraryIds: number[], all: boolean): Promise<WorkedOutSeries> {
    const visibility = { ...workVisibilityFor(user, libraryIds), libraryIds };
    const [state, members] = await Promise.all([
      this.repo.state(seriesId),
      this.repo.members(seriesId, libraryIds, visibility.contentFilters ?? undefined),
    ]);
    if (!state || members.length === 0) throw new NotFoundException('Series not found');

    const listed = state.linkState === 'linked' ? await this.repo.entries(seriesId) : [];
    const { ownership, books } = await this.copies.resolve(state.seriesName, listed, members, visibility);
    const { slots, counts } = buildSeriesTimeline({
      entries: listed.map((row) => row.entry),
      ownership,
      extraBookIds: listed.length > 0 ? extraBookIds(members, ownership, withoutHiddenLibraries(libraryIds, user, 'series')) : [],
      all,
      today: new Date(),
    });
    return {
      summary: { state: state.linkState ?? 'unchecked', checkedAt: state.checkedAt?.toISOString() ?? null, ...counts },
      slots,
      order: orderOf(slots),
      books,
      inSeries: new Set(members.map((member) => member.bookId)),
      expiresAt: Date.now() + LIST_KEPT_MS,
    };
  }

  /** A book may have moved, or gained a tag this reader does not see, since the list was worked out. */
  private async stillVisible(slots: TimelineSlot[], user: RequestUser, libraryIds: number[]): Promise<boolean> {
    const bookIds = [...new Set(slots.flatMap(bookIdsOf))];
    return (await this.works.describeBooks(bookIds, workVisibilityFor(user, libraryIds))).length === bookIds.length;
  }

  /** Only the most recent lists stay, the oldest leaving first. */
  private keep(key: string, list: WorkedOutSeries): void {
    this.kept.delete(key);
    this.kept.set(key, list);
    if (this.kept.size > LISTS_KEPT) this.kept.delete(this.kept.keys().next().value!);
  }

  /** Reads the cards, the read state and the requests for one page of slots, each asked once. */
  private async withBooks(
    slots: TimelineSlot[],
    user: RequestUser,
    seriesId: number,
    { books, inSeries }: Pick<WorkedOutSeries, 'books' | 'inSeries'>,
    libraryIds: number[],
  ): Promise<SeriesSlot[]> {
    const shown = new Map(slots.flatMap((slot) => (slot.kind === 'owned' ? [[slot.entry.id, shownCopy(slot.copies, inSeries)] as const] : [])));
    const cardIds = slots.flatMap((slot) => {
      if (slot.kind === 'extra') return [slot.bookId];
      return slot.kind === 'owned' ? [shown.get(slot.entry.id)!.bookId] : [];
    });
    const copyIds = slots.flatMap((slot) => (slot.kind === 'owned' ? slot.copies.map((copy) => copy.bookId) : []));
    const unowned = slots.flatMap((slot) => (slot.kind === 'extra' || slot.kind === 'owned' ? [] : [slot.entry]));
    const [cards, read, asked] = await Promise.all([
      this.series.cardsInSeries(seriesId, cardIds, user.id),
      this.repo.readBookIds(user.id, copyIds),
      this.slotRequests.forEntries(unowned, user, libraryIds),
    ]);
    const cardById = new Map(cards.map((card) => [card.id, card]));

    return slots.flatMap((slot): SeriesSlot[] => {
      if (slot.kind === 'extra') {
        const book = cardById.get(slot.bookId);
        return book ? [{ kind: 'extra', book }] : [];
      }
      if (slot.kind === 'check') {
        const candidates = slot.bookIds
          .slice(0, CANDIDATES_SHOWN)
          .map((bookId) => ({ bookId, title: books.get(bookId)?.title?.trim() || `#${bookId}` }));
        return [{ kind: 'check', entry: slot.entry, candidates, requests: asked.get(slot.entry.id)!.requests }];
      }
      if (slot.kind !== 'owned') {
        const { requests, blocked } = asked.get(slot.entry.id)!;
        return [
          slot.kind === 'missing' ? { kind: 'missing', entry: slot.entry, requests, blocked } : { kind: 'upcoming', entry: slot.entry, requests },
        ];
      }
      const copy = shown.get(slot.entry.id)!;
      const book = cardById.get(copy.bookId);
      if (!book) return [];
      return [
        {
          kind: 'owned',
          entry: slot.entry,
          book,
          otherCopies: slot.copies.length - 1,
          read: slot.copies.some((owned) => read.has(owned.bookId)),
          otherCopyRead: slot.copies.some((owned) => owned.bookId !== copy.bookId && read.has(owned.bookId)),
          match: slot.copies.some((owned) => owned.match === 'exact') ? 'exact' : 'unconfirmed',
        },
      ];
    });
  }
}

function orderOf(slots: TimelineSlot[]): string {
  const places = slots.map((slot) => (slot.kind === 'extra' ? `b${slot.bookId}` : `e${slot.entry.id}`));
  return createHash('sha256').update(places.join()).digest('base64url').slice(0, 16);
}

function bookIdsOf(slot: TimelineSlot): number[] {
  if (slot.kind === 'extra') return [slot.bookId];
  if (slot.kind === 'owned') return slot.copies.map((copy) => copy.bookId);
  return slot.kind === 'check' ? slot.bookIds : [];
}

/** The copy whose card stands for the book: one filed in the series first, then the surest, then the oldest. */
function shownCopy<T extends { bookId: number; match: string }>(copies: readonly T[], inSeries: ReadonlySet<number>): T {
  const rank = (copy: T) => (inSeries.has(copy.bookId) ? 0 : 2) + (copy.match === 'exact' ? 0 : 1);
  return [...copies].sort((a, b) => rank(a) - rank(b) || a.bookId - b.bookId)[0]!;
}

/**
 * The series' books no entry claims. Books in a library hidden from the Series page stay out, as they
 * do from the reader's own list, unless the whole series lives there.
 */
function extraBookIds(members: SeriesMember[], ownership: SeriesOwnership, shownLibraryIds: number[]): number[] {
  const claimed = new Set([...ownership.copies.values()].flat().map((copy) => copy.bookId));
  const shown = members.filter((member) => shownLibraryIds.includes(member.libraryId));
  return (shown.length > 0 ? shown : members).filter((member) => !claimed.has(member.bookId)).map((member) => member.bookId);
}
