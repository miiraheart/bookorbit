import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { SeriesMatchCandidate, SeriesSettings } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { BookService } from '../book/book.service';
import { UserBookStatusService } from '../user-book-status/user-book-status.service';
import type {
  AddSeriesVolumeDto,
  ReadingOrderDto,
  UpdateReadingOrderDto,
  UpdateSeriesCatalogDto,
  UpdateSeriesVolumeDto,
} from './dto/series-catalog.dto';
import { SeriesCatalogRepository } from './series-catalog.repository';
import { SeriesCatalogService } from './series-catalog.service';
import { SeriesOrdersRepository } from './series-orders.repository';
import { SeriesSettingsRepository } from './series-settings.repository';
import { SeriesViewService } from './series-view.service';

/**
 * What a person changes on a series: fixes to the catalogue (each one pinned, so a refresh keeps
 * it), links between volumes and books, the match queue, read marks and reading orders.
 */
@Injectable()
export class SeriesActionsService {
  constructor(
    private readonly repository: SeriesCatalogRepository,
    private readonly catalog: SeriesCatalogService,
    private readonly orders: SeriesOrdersRepository,
    private readonly view: SeriesViewService,
    private readonly statuses: UserBookStatusService,
    private readonly books: BookService,
    private readonly settingsRepository: SeriesSettingsRepository,
  ) {}

  settings(userId: number): Promise<SeriesSettings> {
    return this.settingsRepository.get(userId);
  }

  /** Read sync is turned on only by her first confirmed catch-up (so nothing is marked unseen); after that she switches it. */
  async saveSettings(userId: number, settings: Omit<SeriesSettings, 'readSync'> & { readSync?: boolean }): Promise<SeriesSettings> {
    const current = await this.settingsRepository.get(userId);
    await this.settingsRepository.save(userId, { ...settings, readSync: current.readSync === null ? null : (settings.readSync ?? current.readSync) });
    return this.settingsRepository.get(userId);
  }

  async updateCatalog(seriesId: number, dto: UpdateSeriesCatalogDto): Promise<void> {
    if (!(await this.repository.findSeries(seriesId))) throw new NotFoundException('Series not found');
    await this.repository.updateSeries(seriesId, {
      ...(dto.hardcoverSeriesId !== undefined ? { hardcoverSeriesId: dto.hardcoverSeriesId, hardcoverPinned: true, catalogCheckedAt: null } : {}),
      ...(dto.isCompleted !== undefined ? { isCompleted: dto.isCompleted, completedPinned: dto.isCompleted !== null } : {}),
      ...(dto.totalOverride !== undefined ? { totalOverride: dto.totalOverride } : {}),
    });
    if (dto.hardcoverSeriesId) await this.catalog.refresh(seriesId);
  }

  async updateVolume(volumeId: number, dto: UpdateSeriesVolumeDto): Promise<void> {
    const volume = await this.repository.findVolume(volumeId);
    if (!volume) throw new NotFoundException('Volume not found');
    const from = dto.coversFrom !== undefined ? dto.coversFrom : volume.coversFrom;
    const to = dto.coversTo !== undefined ? dto.coversTo : volume.coversTo;
    if (from !== null && to !== null && from > to) throw new BadRequestException('An omnibus covers a range that starts before it ends');
    await this.repository.updateVolume(volumeId, { ...dto, pinned: true });
  }

  async addVolume(seriesId: number, dto: AddSeriesVolumeDto): Promise<number> {
    if (!(await this.repository.findSeries(seriesId))) throw new NotFoundException('Series not found');
    const id = await this.repository.insertVolume({
      seriesId,
      title: dto.title,
      position: dto.position ?? null,
      label: dto.label ?? (dto.position !== null && dto.position !== undefined ? String(dto.position) : null),
      kind: dto.kind,
      releaseDate: dto.releaseDate ?? null,
      source: 'manual',
      pinned: true,
    });
    await this.catalog.rematch(seriesId);
    return id;
  }

  async linkBook(volumeId: number, bookId: number, user: RequestUser): Promise<void> {
    if (!(await this.repository.findVolume(volumeId))) throw new NotFoundException('Volume not found');
    await this.books.verifyBookAccess(bookId, user);
    await this.repository.link(volumeId, bookId, 'manual', 'manual');
  }

  /** Unlinked by a person: the pair is remembered as rejected, so matching never links it again. */
  async unlinkBook(volumeId: number, bookId: number): Promise<void> {
    await this.repository.unlink(volumeId, bookId);
    await this.repository.queue(volumeId, bookId, 0, 'unlinked by a person');
    const match = (await this.repository.pendingMatches()).find((entry) => entry.volumeId === volumeId && entry.bookId === bookId);
    if (match) await this.repository.resolveMatch(match.id, 'rejected');
  }

  async matches(seriesId?: number): Promise<SeriesMatchCandidate[]> {
    const rows = await this.repository.pendingMatches(seriesId);
    return rows.map((row) => ({ ...row, bookTitle: row.bookTitle ?? `#${row.bookId}` }));
  }

  async resolveMatch(matchId: number, accept: boolean): Promise<void> {
    const match = await this.repository.findMatch(matchId);
    if (!match) throw new NotFoundException('Match not found');
    if (accept) await this.repository.link(match.volumeId, match.bookId, 'manual', 'confirmed');
    await this.repository.resolveMatch(matchId, accept ? 'accepted' : 'rejected');
  }

  /**
   * Marks volumes read or not: library books she can open get a status set by hand; a volume
   * not in the library is marked on its own.
   */
  async markRead(seriesId: number, volumeIds: number[], read: boolean, user: RequestUser): Promise<void> {
    const timeline = await this.view.timeline(seriesId, user);
    const chosen = timeline.volumes.filter((row) => volumeIds.includes(row.id));
    const bookIds = chosen.flatMap((row) => row.bookIds);
    const unowned = chosen.filter((row) => row.bookIds.length === 0 && row.id > 0).map((row) => row.id);
    await this.statuses.bulkSetManual(user.id, bookIds, read ? 'read' : 'unread');
    await this.orders.markVolumesRead(user.id, unowned, read);
  }

  async createOrder(seriesId: number, dto: ReadingOrderDto, user: RequestUser): Promise<number> {
    await this.assertVolumes(seriesId, dto.volumeIds);
    return this.orders.create(user.id, seriesId, dto.name, dto.volumeIds);
  }

  async updateOrder(seriesId: number, orderId: number, dto: UpdateReadingOrderDto, user: RequestUser): Promise<void> {
    const order = await this.orders.find(user.id, orderId);
    if (!order || order.seriesId !== seriesId) throw new NotFoundException('Reading order not found');
    if (dto.volumeIds) await this.assertVolumes(seriesId, dto.volumeIds);
    await this.orders.update(orderId, dto);
  }

  async removeOrder(seriesId: number, orderId: number, user: RequestUser): Promise<void> {
    const order = await this.orders.find(user.id, orderId);
    if (!order || order.seriesId !== seriesId) throw new NotFoundException('Reading order not found');
    await this.orders.remove(orderId);
  }

  private async assertVolumes(seriesId: number, volumeIds: number[]): Promise<void> {
    const own = new Set((await this.repository.findVolumes(seriesId)).map((volume) => volume.id));
    if (volumeIds.some((id) => !own.has(id))) throw new BadRequestException('A reading order lists only volumes of its series');
  }
}
