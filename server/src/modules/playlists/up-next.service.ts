import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';

import type { UpNextFillMode, UpNextResponse } from '@bookorbit/types';
import type { RequestUser } from '../../common/types/request-user';
import type { Playlist } from '../../db/schema';
import { NextUpService } from '../collection/next-up.service';
import { PlaylistViewService } from './playlist-view.service';
import { PlaylistsRepository } from './playlists.repository';

const QUEUE_NAME = 'Up next';
const HISTORY_SIZE = 20;

/**
 * Up next: the Next Up queue shown as a playlist. Its books stay in the Next Up collection that every
 * client already uses; the queue row beside it mirrors that order and adds what a collection cannot
 * hold: notes, due dates, a format per book, and wanted rows for books not in the library yet.
 */
@Injectable()
export class UpNextService {
  constructor(
    private readonly repo: PlaylistsRepository,
    private readonly views: PlaylistViewService,
    private readonly nextUp: NextUpService,
  ) {}

  /** The queue row, brought in line with Next Up first. Wanted rows whose request landed join the queue. */
  async queue(user: RequestUser): Promise<Playlist> {
    const queue = await this.repo.ensureQueue(user.id, QUEUE_NAME);
    const landed = await this.repo.findLandedWanted(queue.id);
    if (landed.length > 0) {
      await this.nextUp.addBooks({ bookIds: landed.map((row) => row.bookId!) }, 'end', user);
      await this.repo.deleteItems(
        queue.id,
        landed.map((row) => row.itemId),
      );
    }
    const state = await this.nextUp.getState(user);
    await this.repo.syncQueue(queue.id, state.bookIds);
    return queue;
  }

  async view(user: RequestUser): Promise<UpNextResponse> {
    const queue = await this.queue(user);
    const [items, playlist, history, nowId] = await Promise.all([
      this.views.items(user, queue),
      this.views.detail(user, queue),
      this.repo.findHistory(user.id, HISTORY_SIZE),
      this.repo.findNowBookId(user.id),
    ]);
    const visibleHistory = new Set(
      await this.views.visibleIds(
        user,
        history.map((row) => row.bookId),
      ),
    );
    let now = nowId === null ? null : (items.find((item) => item.bookId === nowId) ?? null);
    if (nowId !== null && !now) {
      const card = (await this.views.loadCards(user, [nowId])).get(nowId);
      const facts = (await this.repo.mediaFacts([nowId])).get(nowId);
      now = card
        ? {
            id: null,
            position: -1,
            bookId: nowId,
            format: 'auto',
            label: null,
            note: null,
            dueDate: null,
            addedAt: null,
            book: card,
            wanted: null,
            durationSeconds: facts?.durationSeconds ?? null,
            hasEbook: facts?.hasEbook ?? false,
            hasAudio: facts?.hasAudio ?? false,
            finished: false,
          }
        : null;
    }
    return {
      playlist,
      items,
      now,
      history: history
        .filter((row) => visibleHistory.has(row.bookId))
        .map((row) => ({ bookId: row.bookId, title: row.title, finishedAt: row.finishedAt.toISOString() })),
    };
  }

  /** Puts a finished book back at the top of the queue. */
  async undo(bookId: number, user: RequestUser): Promise<UpNextResponse> {
    if (!(await this.repo.deleteHistory(user.id, bookId))) throw new NotFoundException('That book is not in the recently finished list');
    await this.nextUp.addBooks({ bookIds: [bookId] }, 'next', user);
    return this.view(user);
  }

  /** Fills the queue from a playlist or a series, unfinished books only, after what is queued or instead of it. */
  async fill(source: 'playlist' | 'series', id: number, mode: UpNextFillMode, user: RequestUser): Promise<{ added: number }> {
    let bookIds: number[];
    if (source === 'playlist') {
      const playlist = await this.repo.findOwned(id, user.id);
      if (!playlist || playlist.kind === 'queue') throw new NotFoundException('Playlist not found');
      bookIds = await this.views.bookIds(user, playlist);
    } else {
      bookIds = await this.views.visibleIds(user, await this.repo.findSeriesBookIds(id));
    }
    const finished = await this.repo.findFinished(user.id, bookIds);
    const fresh = bookIds.filter((bookId) => !finished.has(bookId));
    if (fresh.length === 0) throw new BadRequestException('Nothing left to queue there');
    if (mode === 'replace') {
      const state = await this.nextUp.getState(user);
      if (state.bookIds.length > 0) await this.nextUp.removeBooks(state.bookIds, user);
    }
    const before = (await this.nextUp.getState(user)).bookIds.length;
    const after = (await this.nextUp.addBooks({ bookIds: fresh }, 'end', user)).bookIds.length;
    return { added: after - before };
  }

  /** Mirrors a queue edit made through the playlist routes into Next Up. */
  async afterRemove(user: RequestUser, bookIds: number[]): Promise<void> {
    if (bookIds.length > 0) await this.nextUp.removeBooks(bookIds, user);
  }

  async afterAdd(user: RequestUser, bookIds: number[], at: 'end' | 'start' | number | undefined): Promise<void> {
    if (bookIds.length > 0) await this.nextUp.addBooks({ bookIds }, at === 'start' || at === 1 ? 'next' : 'end', user);
  }

  async afterReorder(user: RequestUser, queueId: number): Promise<void> {
    const order = await this.repo.findBookIds(queueId);
    await this.nextUp.reorder(order, user);
  }
}
