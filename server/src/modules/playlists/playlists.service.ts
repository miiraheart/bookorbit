import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';

import { PLAYLIST_MAX_ITEMS, type PlaylistAddResult, type PlaylistDetail, type PlaylistItemsResponse, type PlaylistSummary } from '@bookorbit/types';
import type { RequestUser } from '../../common/types/request-user';
import { normalizeIconValue } from '../../common/utils/icon-value.utils';
import type { NewPlaylist, Playlist } from '../../db/schema';
import { validateGroupRule } from '../book/utils/group-rule.validator';
import type { CreatePlaylistDto, MovePlaylistItemsDto, PlaylistBulkDto, UpdatePlaylistDto, UpdatePlaylistItemDto } from './dto/playlist.dto';
import { PlaylistCoverService } from './playlist-cover.service';
import { PlaylistViewService } from './playlist-view.service';
import { PlaylistsRepository } from './playlists.repository';
import { UpNextService } from './up-next.service';

@Injectable()
export class PlaylistsService {
  constructor(
    private readonly repo: PlaylistsRepository,
    private readonly views: PlaylistViewService,
    private readonly covers: PlaylistCoverService,
    private readonly upNext: UpNextService,
  ) {}

  async ownedOrThrow(id: number, user: RequestUser): Promise<Playlist> {
    const playlist = await this.repo.findOwned(id, user.id);
    if (!playlist) throw new NotFoundException('Playlist not found');
    return playlist;
  }

  async findAll(user: RequestUser): Promise<PlaylistSummary[]> {
    return this.views.summaries(user, await this.repo.findAllForUser(user.id));
  }

  async findOne(id: number, user: RequestUser): Promise<PlaylistDetail> {
    const playlist = await this.ownedOrThrow(id, user);
    return this.views.detail(user, playlist.kind === 'queue' ? await this.upNext.queue(user) : playlist);
  }

  async items(id: number, user: RequestUser): Promise<PlaylistItemsResponse> {
    const owned = await this.ownedOrThrow(id, user);
    const playlist = owned.kind === 'queue' ? await this.upNext.queue(user) : owned;
    const items = await this.views.items(user, playlist);
    return { playlist: await this.views.detail(user, playlist), items };
  }

  async create(dto: CreatePlaylistDto, user: RequestUser, bookIds: number[] = []): Promise<PlaylistDetail> {
    await this.assertNameFree(user.id, dto.name);
    const playlist = await this.repo.insert({
      userId: user.id,
      ...this.fields(dto),
      name: dto.name.trim(),
      displayOrder: await this.repo.nextDisplayOrder(user.id),
    });
    if (bookIds.length > 0 && playlist.kind === 'manual') await this.addBooks(playlist.id, { bookIds }, user);
    return this.views.detail(user, playlist);
  }

  async update(id: number, dto: UpdatePlaylistDto, user: RequestUser): Promise<PlaylistDetail> {
    const playlist = await this.ownedOrThrow(id, user);
    if (playlist.kind === 'queue' && (dto.name !== undefined || dto.kind !== undefined || dto.filter !== undefined)) {
      throw new BadRequestException('Up next keeps its name and stays a queue');
    }
    if (dto.name !== undefined) await this.assertNameFree(user.id, dto.name, id);
    const values: Partial<NewPlaylist> = { ...this.fields(dto) };
    if (dto.name !== undefined) values.name = dto.name.trim();
    if (dto.kind === 'manual' && playlist.kind === 'smart') throw new BadRequestException('Freeze a smart playlist to make it manual');
    const updated = await this.repo.update(id, user.id, values);
    return this.views.detail(user, updated ?? playlist);
  }

  async remove(id: number, user: RequestUser): Promise<void> {
    if ((await this.ownedOrThrow(id, user)).kind === 'queue') throw new BadRequestException('Up next cannot be deleted');
    await this.covers.remove(user.id, id);
    await this.repo.delete(id, user.id);
  }

  async reorderPlaylists(ids: number[], user: RequestUser): Promise<void> {
    if (new Set(ids).size !== ids.length) throw new BadRequestException('Duplicate playlist ids');
    const updated = await this.repo.updateDisplayOrders(user.id, ids);
    if (updated !== ids.length) throw new NotFoundException('Playlist not found');
  }

  /** The one call for adding books in a given order: from a card, a selection, or a whole series. */
  async addBooks(
    id: number,
    body: { bookIds: number[]; at?: 'end' | 'start' | number; wanted?: Array<{ title: string; author?: string | null; isbn?: string | null }> },
    user: RequestUser,
  ): Promise<PlaylistAddResult> {
    if (body.at !== undefined && body.at !== 'end' && body.at !== 'start' && !(Number.isInteger(body.at) && body.at >= 1)) {
      throw new BadRequestException("at must be 'end', 'start' or a position from 1");
    }
    const playlist = await this.manualOrThrow(id, user);
    const bookIds = await this.views.visibleIds(user, [...new Set(body.bookIds)]);
    const stats = (await this.repo.statsFor(user.id, [playlist.id])).get(playlist.id);
    if ((stats?.itemCount ?? 0) + bookIds.length > PLAYLIST_MAX_ITEMS)
      throw new BadRequestException(`A playlist holds at most ${PLAYLIST_MAX_ITEMS} books`);
    const at = body.at === undefined || body.at === 'end' ? 'end' : body.at === 'start' ? 0 : Math.max(0, body.at - 1);
    let result = { added: 0, skipped: 0 };
    if (playlist.kind === 'queue' && bookIds.length > 0) {
      const before = (await this.repo.findBookIds((await this.upNext.queue(user)).id)).length;
      await this.upNext.afterAdd(user, bookIds, body.at);
      const after = (await this.repo.findBookIds((await this.upNext.queue(user)).id)).length;
      result = { added: after - before, skipped: bookIds.length - (after - before) };
    } else if (bookIds.length > 0) {
      result = await this.repo.insertBooks(playlist.id, bookIds, at);
    }
    const wanted = (body.wanted ?? []).filter((row) => row.title.trim());
    const wantedAdded = await this.repo.insertWanted(
      playlist.id,
      wanted.map((row) => ({
        title: row.title.trim(),
        author: row.author?.trim() || null,
        isbn: row.isbn?.replace(/[^0-9Xx]/g, '') || null,
        label: null,
        bookId: null,
      })),
    );
    await this.repo.touch(playlist.id);
    return { added: result.added + wantedAdded, skipped: result.skipped + (body.bookIds.length - bookIds.length) };
  }

  async removeItems(id: number, body: { itemIds?: number[]; bookIds?: number[] }, user: RequestUser): Promise<{ removed: number }> {
    const playlist = await this.manualOrThrow(id, user);
    const leaving = playlist.kind === 'queue' ? await this.queuedBooksOf(playlist.id, body) : [];
    const removed = (await this.repo.deleteItems(playlist.id, body.itemIds ?? [])) + (await this.repo.deleteBooks(playlist.id, body.bookIds ?? []));
    await this.upNext.afterRemove(user, leaving);
    await this.repo.touch(playlist.id);
    return { removed };
  }

  async reorderItems(id: number, itemIds: number[], user: RequestUser): Promise<void> {
    const playlist = await this.manualOrThrow(id, user);
    await this.repo.reorder(playlist.id, itemIds);
    if (playlist.kind === 'queue') await this.upNext.afterReorder(user, playlist.id);
    await this.repo.touch(playlist.id);
  }

  async updateItem(id: number, itemId: number, dto: UpdatePlaylistItemDto, user: RequestUser) {
    const playlist = await this.manualOrThrow(id, user);
    const updated = await this.repo.updateItem(playlist.id, itemId, {
      ...(dto.note !== undefined ? { note: dto.note?.trim() || null } : {}),
      ...(dto.dueDate !== undefined ? { dueDate: dto.dueDate } : {}),
      ...(dto.label !== undefined ? { label: dto.label?.trim() || null } : {}),
      ...(dto.format !== undefined ? { format: dto.format } : {}),
      ...(dto.requestId !== undefined ? { requestId: dto.requestId } : {}),
    });
    if (!updated) throw new NotFoundException('Playlist item not found');
    if (dto.position !== undefined) {
      const order = (await this.repo.findItems(playlist.id)).map((row) => row.item.id).filter((itemIdInList) => itemIdInList !== itemId);
      order.splice(Math.max(0, Math.min(dto.position - 1, order.length)), 0, itemId);
      await this.repo.reorder(playlist.id, order);
      if (playlist.kind === 'queue') await this.upNext.afterReorder(user, playlist.id);
    }
    await this.repo.touch(playlist.id);
    return { ok: true };
  }

  async moveItems(id: number, dto: MovePlaylistItemsDto, user: RequestUser): Promise<PlaylistAddResult> {
    const source = await this.manualOrThrow(id, user);
    const target = await this.manualOrThrow(dto.toPlaylistId, user);
    if (source.id === target.id) throw new BadRequestException('Pick another playlist');
    const rows = await this.repo.findItemsByIds(source.id, dto.itemIds);
    const bookIds = rows.map((row) => row.bookId).filter((bookId): bookId is number => bookId !== null);
    const result = await this.addBooks(target.id, { bookIds }, user);
    const wanted = rows.filter((row) => row.bookId === null);
    await this.repo.insertWanted(
      target.id,
      wanted.map((row) => ({ title: row.wantedTitle ?? '', author: row.wantedAuthor, isbn: row.wantedIsbn, label: row.label, bookId: null })),
    );
    if (!dto.copy) {
      await this.repo.deleteItems(source.id, dto.itemIds);
      if (source.kind === 'queue') await this.upNext.afterRemove(user, bookIds);
    }
    return { added: result.added + wanted.length, skipped: result.skipped };
  }

  /** Adds one selection to several playlists at once, or starts a new one from it. */
  async bulk(dto: PlaylistBulkDto, user: RequestUser): Promise<{ playlists: number[]; added: number }> {
    const touched: number[] = [];
    let added = 0;
    for (const playlistId of dto.playlistIds ?? []) {
      added += (await this.addBooks(playlistId, { bookIds: dto.bookIds }, user)).added;
      touched.push(playlistId);
    }
    if (dto.create) {
      const created = await this.create({ name: dto.create.name }, user, dto.bookIds);
      touched.push(created.id);
      added += created.itemCount;
    }
    return { playlists: touched, added };
  }

  /** Snapshots a smart playlist's current books into a new manual one. */
  async freeze(id: number, user: RequestUser): Promise<PlaylistDetail> {
    const playlist = await this.ownedOrThrow(id, user);
    if (playlist.kind !== 'smart') throw new BadRequestException('Only a smart playlist can be frozen');
    const bookIds = await this.views.smartBookIds(user, playlist);
    return this.create(
      { name: await this.freeName(user.id, playlist.name), description: playlist.description, icon: playlist.icon, color: playlist.color },
      user,
      bookIds,
    );
  }

  /** Records an uploaded cover (its version is the file time) or, with null, the return to the book mosaic. */
  async setCover(id: number, user: RequestUser, version: number | null): Promise<void> {
    await this.repo.update(id, user.id, version === null ? { coverMode: 'mosaic', coverVersion: 0 } : { coverMode: 'custom', coverVersion: version });
  }

  async duplicate(id: number, user: RequestUser): Promise<PlaylistDetail> {
    const playlist = await this.ownedOrThrow(id, user);
    const name = await this.freeName(user.id, playlist.name);
    if (playlist.kind === 'smart') {
      return this.create(
        {
          name,
          description: playlist.description,
          icon: playlist.icon,
          color: playlist.color,
          kind: 'smart',
          filter: playlist.filter,
          sort: playlist.sort,
          limitCount: playlist.limitCount,
          limitMinutes: playlist.limitMinutes,
          limitPick: playlist.limitPick,
        },
        user,
      );
    }
    const created = await this.create({ name, description: playlist.description, icon: playlist.icon, color: playlist.color }, user);
    const rows = (await this.repo.findItems(playlist.id)).map((row) => row.item);
    await this.repo.insertWanted(
      created.id,
      rows.map((row) => ({ title: row.wantedTitle ?? '', author: row.wantedAuthor, isbn: row.wantedIsbn, label: row.label, bookId: row.bookId })),
    );
    return this.views.detail(user, (await this.repo.findOwned(created.id, user.id))!);
  }

  private async manualOrThrow(id: number, user: RequestUser): Promise<Playlist> {
    const playlist = await this.ownedOrThrow(id, user);
    if (playlist.kind === 'smart') throw new BadRequestException('A smart playlist fills itself from its rules');
    return playlist;
  }

  private async queuedBooksOf(queueId: number, body: { itemIds?: number[]; bookIds?: number[] }): Promise<number[]> {
    const rows = await this.repo.findItemsByIds(queueId, body.itemIds ?? []);
    return [...rows.map((row) => row.bookId).filter((bookId): bookId is number => bookId !== null), ...(body.bookIds ?? [])];
  }

  private async assertNameFree(userId: number, name: string, exceptId?: number): Promise<void> {
    if (!name.trim()) throw new BadRequestException('A playlist needs a name');
    if (await this.repo.nameTaken(userId, name.trim(), exceptId)) throw new ConflictException('You already have a playlist with this name');
  }

  private async freeName(userId: number, base: string): Promise<string> {
    for (let n = 2; n < 100; n++) {
      const candidate = `${base} (${n})`;
      if (!(await this.repo.nameTaken(userId, candidate))) return candidate;
    }
    return `${base} (${Date.now()})`;
  }

  private fields(dto: Partial<CreatePlaylistDto>): Partial<NewPlaylist> {
    const values: Partial<NewPlaylist> = {};
    if (dto.description !== undefined) values.description = dto.description?.trim() || null;
    if (dto.icon !== undefined) values.icon = dto.icon ? normalizeIconValue(dto.icon) : null;
    if (dto.color !== undefined) values.color = dto.color || null;
    if (dto.kind !== undefined) values.kind = dto.kind;
    if (dto.filter !== undefined) values.filter = validateGroupRule(dto.filter);
    if (dto.sort !== undefined) values.sort = dto.sort;
    if (dto.limitCount !== undefined) values.limitCount = dto.limitCount;
    if (dto.limitMinutes !== undefined) values.limitMinutes = dto.limitMinutes;
    if (dto.limitPick !== undefined) values.limitPick = dto.limitPick;
    if (dto.targetDate !== undefined) values.targetDate = dto.targetDate;
    if (dto.pinnedHome !== undefined) values.pinnedHome = dto.pinnedHome;
    if (dto.pinnedSidebar !== undefined) values.pinnedSidebar = dto.pinnedSidebar;
    if (dto.pinOrder !== undefined) values.pinOrder = dto.pinOrder;
    if (dto.archived !== undefined) values.archived = dto.archived;
    return values;
  }
}
