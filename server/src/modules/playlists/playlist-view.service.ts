import { Injectable } from '@nestjs/common';
import { and, inArray, type SQL } from 'drizzle-orm';

import {
  PLAYLIST_MAX_ITEMS,
  type BookCard,
  type PlaylistBookIndex,
  type PlaylistDetail,
  type PlaylistItemView,
  type PlaylistSummary,
  type SortSpec,
} from '@bookorbit/types';
import type { RequestUser } from '../../common/types/request-user';
import { resolveTimeZone } from '../../common/utils/timezone.utils';
import { books, type Playlist } from '../../db/schema';
import { BookCoverStore } from '../book-cover-store/book-cover-store.service';
import { BookQueryBuilder } from '../book/book-query-builder.service';
import { BookReadService } from '../book/book-read.service';
import { BookService } from '../book/book.service';
import { validateGroupRule } from '../book/utils/group-rule.validator';
import { assembleBookCards } from '../book/utils/assemble-book-cards';
import { LibraryService } from '../library/library.service';
import { PlaylistsRepository, type BookMediaFacts, type PlaylistStats } from './playlists.repository';

const EMPTY_STATS: PlaylistStats = { itemCount: 0, finishedCount: 0, totalSeconds: 0, coverBookIds: [] };
const DEFAULT_SMART_SORT: SortSpec[] = [{ field: 'addedAt', dir: 'desc' }];

/** Reads playlists the way the pages show them: stats, hydrated cards, smart results, the continue target. */
@Injectable()
export class PlaylistViewService {
  constructor(
    private readonly repo: PlaylistsRepository,
    private readonly libraryService: LibraryService,
    private readonly queryBuilder: BookQueryBuilder,
    private readonly bookService: BookService,
    private readonly bookReadService: BookReadService,
    private readonly coverStore: BookCoverStore,
  ) {}

  toSummary(playlist: Playlist, stats: PlaylistStats = EMPTY_STATS): PlaylistSummary {
    return {
      id: playlist.id,
      name: playlist.name,
      description: playlist.description,
      icon: playlist.icon,
      color: playlist.color,
      kind: playlist.kind,
      coverMode: playlist.coverMode === 'custom' ? 'custom' : 'mosaic',
      coverVersion: playlist.coverVersion,
      coverBookIds: stats.coverBookIds,
      itemCount: stats.itemCount,
      finishedCount: stats.finishedCount,
      totalSeconds: stats.totalSeconds,
      targetDate: playlist.targetDate,
      pinnedHome: playlist.pinnedHome,
      pinnedSidebar: playlist.pinnedSidebar,
      pinOrder: playlist.pinOrder,
      archived: playlist.archived,
      displayOrder: playlist.displayOrder,
      updatedAt: playlist.updatedAt.toISOString(),
    };
  }

  toDetail(playlist: Playlist, stats: PlaylistStats = EMPTY_STATS): PlaylistDetail {
    return {
      ...this.toSummary(playlist, stats),
      filter: playlist.filter,
      sort: playlist.sort,
      limitCount: playlist.limitCount,
      limitMinutes: playlist.limitMinutes,
      limitPick: playlist.limitPick,
    };
  }

  async summaries(user: RequestUser, playlists: Playlist[]): Promise<PlaylistSummary[]> {
    const manual = playlists.filter((playlist) => playlist.kind !== 'smart');
    const stats = await this.repo.statsFor(
      user.id,
      manual.map((playlist) => playlist.id),
    );
    const smartStats = new Map<number, PlaylistStats>();
    for (const playlist of playlists.filter((candidate) => candidate.kind === 'smart')) {
      const bookIds = await this.smartBookIds(user, playlist);
      smartStats.set(playlist.id, await this.statsForBookIds(user, bookIds));
    }
    return playlists.map((playlist) => this.toSummary(playlist, stats.get(playlist.id) ?? smartStats.get(playlist.id)));
  }

  async detail(user: RequestUser, playlist: Playlist): Promise<PlaylistDetail> {
    if (playlist.kind === 'smart') return this.toDetail(playlist, await this.statsForBookIds(user, await this.smartBookIds(user, playlist)));
    const stats = await this.repo.statsFor(user.id, [playlist.id]);
    return this.toDetail(playlist, stats.get(playlist.id));
  }

  async items(user: RequestUser, playlist: Playlist): Promise<PlaylistItemView[]> {
    if (playlist.kind === 'smart') {
      const bookIds = await this.smartBookIds(user, playlist);
      const [cards, facts] = await Promise.all([this.loadCards(user, bookIds), this.repo.mediaFacts(bookIds)]);
      return bookIds.flatMap((bookId, position) => {
        const card = cards.get(bookId);
        return card
          ? [
              this.view(
                { id: null, position, bookId, format: 'auto', label: null, note: null, dueDate: null, addedAt: null },
                card,
                facts.get(bookId),
                null,
              ),
            ]
          : [];
      });
    }
    await this.repo.fillLandedRequests(playlist.id);
    const rows = await this.repo.findItems(playlist.id);
    const bookIds = rows.map((row) => row.item.bookId).filter((id): id is number => id !== null);
    const [cards, facts] = await Promise.all([this.loadCards(user, bookIds), this.repo.mediaFacts(bookIds)]);
    return rows.flatMap(({ item, requestStatus }) => {
      const base = {
        id: item.id,
        position: item.position,
        bookId: item.bookId,
        format: item.format,
        label: item.label,
        note: item.note,
        dueDate: item.dueDate,
        addedAt: item.addedAt.toISOString(),
      };
      if (item.bookId === null) {
        const wanted = { title: item.wantedTitle ?? '', author: item.wantedAuthor, isbn: item.wantedIsbn, requestId: item.requestId, requestStatus };
        return [this.view(base, null, undefined, wanted)];
      }
      const card = cards.get(item.bookId);
      return card ? [this.view(base, card, facts.get(item.bookId), null)] : [];
    });
  }

  /** The first row not finished yet: where "Continue" and "Play all" start. */
  async next(user: RequestUser, playlist: Playlist, mode: 'any' | 'audio'): Promise<PlaylistItemView | null> {
    const items = await this.items(user, playlist);
    return items.find((item) => item.book && !item.finished && (mode === 'any' || item.hasAudio)) ?? null;
  }

  async bookIndex(user: RequestUser): Promise<PlaylistBookIndex> {
    const rows = await this.repo.bookIndex(user.id);
    const index: PlaylistBookIndex = { playlists: [], books: {} };
    const listed = new Set<number>();
    for (const row of rows) {
      if (!listed.has(row.playlistId)) {
        listed.add(row.playlistId);
        index.playlists.push({ id: row.playlistId, name: row.name });
      }
      if (row.bookId !== null) (index.books[row.bookId] ??= []).push(row.playlistId);
    }
    return index;
  }

  /** The books a playlist holds now, in its order; smart ones evaluated, wanted rows left out. */
  async bookIds(user: RequestUser, playlist: Playlist): Promise<number[]> {
    if (playlist.kind === 'smart') return this.smartBookIds(user, playlist);
    return this.visibleIds(user, await this.repo.findBookIds(playlist.id));
  }

  async smartBookIds(user: RequestUser, playlist: Playlist): Promise<number[]> {
    const filter = validateGroupRule(playlist.filter);
    if (!filter) return [];
    const where = await this.accessWhere(user, filter);
    const pick = playlist.limitPick;
    const sort: SortSpec[] =
      pick === 'random'
        ? [{ field: 'random', dir: 'asc' }]
        : pick === 'oldest'
          ? [{ field: 'addedAt', dir: 'asc' }]
          : playlist.sort.length > 0
            ? playlist.sort
            : DEFAULT_SMART_SORT;
    const needsDurations = pick === 'shortest' || playlist.limitMinutes !== null;
    const size = !needsDurations && playlist.limitCount ? Math.min(playlist.limitCount, PLAYLIST_MAX_ITEMS) : PLAYLIST_MAX_ITEMS;
    let ids = await this.bookService.executeBookIdsQuery(user.id, where, {
      sort,
      pagination: { page: 0, size },
      ...(pick === 'random' ? { randomSeed: playlist.id } : {}),
    });
    if (!needsDurations) return ids;
    const facts = await this.repo.mediaFacts(ids);
    const seconds = (id: number) => facts.get(id)?.durationSeconds ?? Number.POSITIVE_INFINITY;
    if (pick === 'shortest') ids = [...ids].sort((a, b) => seconds(a) - seconds(b));
    if (playlist.limitMinutes !== null) {
      let budget = playlist.limitMinutes * 60;
      ids = ids.filter((id) => {
        const length = facts.get(id)?.durationSeconds ?? null;
        if (length === null || length > budget) return false;
        budget -= length;
        return true;
      });
    }
    return playlist.limitCount ? ids.slice(0, playlist.limitCount) : ids;
  }

  private async statsForBookIds(user: RequestUser, bookIds: number[]): Promise<PlaylistStats> {
    if (bookIds.length === 0) return EMPTY_STATS;
    const [cards, facts] = await Promise.all([this.loadCards(user, bookIds), this.repo.mediaFacts(bookIds)]);
    let finishedCount = 0;
    let totalSeconds = 0;
    for (const id of bookIds) {
      if (cards.get(id)?.readStatus?.status === 'read') finishedCount++;
      totalSeconds += facts.get(id)?.durationSeconds ?? 0;
    }
    return { itemCount: bookIds.length, finishedCount, totalSeconds, coverBookIds: bookIds.slice(0, 4) };
  }

  private view(
    base: Omit<PlaylistItemView, 'book' | 'wanted' | 'durationSeconds' | 'hasEbook' | 'hasAudio' | 'finished'>,
    card: BookCard | null,
    facts: BookMediaFacts | undefined,
    wanted: PlaylistItemView['wanted'],
  ): PlaylistItemView {
    return {
      ...base,
      book: card,
      wanted,
      durationSeconds: facts?.durationSeconds ?? null,
      hasEbook: facts?.hasEbook ?? false,
      hasAudio: facts?.hasAudio ?? false,
      finished: card?.readStatus?.status === 'read',
    };
  }

  private async accessWhere(user: RequestUser, filter: Parameters<BookQueryBuilder['buildWhere']>[0]): Promise<SQL | undefined> {
    const accessibleLibraryIds = await this.libraryService.findAccessibleLibraryIds(user);
    return this.queryBuilder.buildWhere(filter, {
      accessibleLibraryIds,
      userId: user.id,
      timeZone: resolveTimeZone((user.settings as { timezone?: unknown } | undefined)?.timezone, 'UTC'),
      contentFilters: user.isSuperuser ? undefined : user.contentFilters,
    });
  }

  /** The ones the viewer may see today, in the order given: a book moved to a hidden library drops out quietly. */
  async visibleIds(user: RequestUser, bookIds: number[]): Promise<number[]> {
    if (bookIds.length === 0) return [];
    const where = and(await this.accessWhere(user, null), inArray(books.id, bookIds));
    const visible = new Set(await this.bookService.executeBookIdsQuery(user.id, where, { sort: [], pagination: { page: 0, size: bookIds.length } }));
    return bookIds.filter((id) => visible.has(id));
  }

  async loadCards(user: RequestUser, bookIds: number[]): Promise<Map<number, BookCard>> {
    const visible = await this.visibleIds(user, bookIds);
    if (visible.length === 0) return new Map();
    const { rows, authorRows, fileRows, genreRows, progressRows, statusRows, narratorRows, tagRows } = await this.bookReadService.findCardsByBookIds(
      visible,
      user.id,
    );
    const cards = assembleBookCards(rows, authorRows, fileRows, genreRows, progressRows, statusRows, narratorRows, tagRows);
    await this.coverStore.enrichCardFaces(cards);
    await this.bookReadService.attachCardLinks(cards, await this.accessWhere(user, null));
    return new Map(cards.map((card) => [card.id, card]));
  }
}
