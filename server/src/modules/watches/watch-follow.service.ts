import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type {
  BookRequestMediaKind,
  FollowSeriesPayload,
  MonitorVolumePayload,
  SeriesVolumeRow,
  UpdateWatchPayload,
  Watch,
  WatchEvent,
  WatchTrack,
} from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { SeriesViewService } from '../series-catalog/series-view.service';
import { countsTowardComplete } from '../series-catalog/series-state';
import { nextSearchAt, stateFromDate } from './watch-steps';
import { WatchesRepository, type TrackRow, type WatchRow } from './watches.repository';

const HAVE = new Set(['owned', 'covered']);
const UPCOMING = new Set(['dated', 'announced']);

/** The formats of a volume a follow still wants: asked for, and not on the shelf. */
export function missingFormats(row: SeriesVolumeRow, formats: BookRequestMediaKind[]): BookRequestMediaKind[] {
  return formats.filter((format) => !HAVE.has((format === 'ebook' ? row.ebook : row.audiobook).state));
}

/**
 * The volumes a series follow makes book watches for: every counted volume still missing a wanted
 * format when the follow covers missing volumes, else only the ones not out yet.
 */
export function volumesToWatch(rows: SeriesVolumeRow[], formats: BookRequestMediaKind[], includeMissing: boolean): SeriesVolumeRow[] {
  return rows.filter((row) => {
    if (row.id <= 0 || !countsTowardComplete(row)) return false;
    const missing = missingFormats(row, formats);
    if (missing.length === 0) return false;
    if (includeMissing) return true;
    return missing.some((format) => UPCOMING.has((format === 'ebook' ? row.ebook : row.audiobook).state));
  });
}

/** Following series and monitoring volumes: one model, a follow making a book watch per volume. */
@Injectable()
export class WatchFollowService {
  now = () => new Date();

  constructor(
    private readonly repository: WatchesRepository,
    private readonly view: SeriesViewService,
  ) {}

  async followSeries(seriesId: number, dto: FollowSeriesPayload, user: RequestUser): Promise<Watch> {
    this.assertFormats(dto.formats);
    const timeline = await this.view.timeline(seriesId, user);
    const existing = await this.repository.activeSeriesFollow(user.id, seriesId);
    const values = {
      formats: dto.formats,
      scope: dto.scope,
      includeMissing: dto.includeMissing,
      alertBelowWish: dto.alertBelowWish ?? false,
      language: dto.language ?? null,
    };
    const watchId = existing
      ? (await this.repository.update(existing.id, values), existing.id)
      : await this.repository.create({ userId: user.id, kind: 'series', seriesId, title: timeline.name, ...values }, []);
    const watch = (await this.repository.find(watchId))!;
    await this.syncSeries(watch, timeline.volumes, dto.cutoffTiers ?? {});
    return this.present(watch);
  }

  /** Makes the book watches a follow is missing. Returns the volumes that got one, for "new book" alerts. */
  async syncSeries(follow: WatchRow, rows: SeriesVolumeRow[], cutoffTiers: FollowSeriesPayload['cutoffTiers'] = {}): Promise<SeriesVolumeRow[]> {
    const made: SeriesVolumeRow[] = [];
    for (const row of volumesToWatch(rows, follow.formats, follow.includeMissing)) {
      if (await this.repository.activeVolumeWatch(follow.userId, row.id)) continue;
      await this.createVolumeWatch(follow.userId, row, missingFormats(row, follow.formats), {
        parentId: follow.id,
        scope: follow.scope,
        alertBelowWish: follow.alertBelowWish,
        language: follow.language,
        cutoffTiers,
        seriesId: follow.seriesId,
      });
      made.push(row);
    }
    return made;
  }

  async monitorVolume(seriesId: number, volumeId: number, dto: MonitorVolumePayload, user: RequestUser): Promise<Watch> {
    this.assertFormats(dto.formats);
    const timeline = await this.view.timeline(seriesId, user);
    const row = timeline.volumes.find((volume) => volume.id === volumeId);
    if (!row || row.id <= 0) throw new NotFoundException('Volume not found');
    const existing = await this.repository.activeVolumeWatch(user.id, volumeId);
    if (existing) return this.present(existing);
    const formats = missingFormats(row, dto.formats);
    if (formats.length === 0) throw new BadRequestException('Every format asked for is already in the library');
    const id = await this.createVolumeWatch(user.id, row, formats, {
      parentId: null,
      scope: dto.scope,
      alertBelowWish: dto.alertBelowWish ?? false,
      language: null,
      cutoffTiers: dto.cutoffTiers ?? {},
      seriesId,
    });
    return this.present((await this.repository.find(id))!);
  }

  async list(user: RequestUser): Promise<Watch[]> {
    const rows = await this.repository.listForUser(user.id);
    return this.presentMany(rows);
  }

  async get(watchId: number, user: RequestUser): Promise<Watch> {
    return this.present(await this.owned(watchId, user));
  }

  async update(watchId: number, dto: UpdateWatchPayload, user: RequestUser): Promise<Watch> {
    const watch = await this.owned(watchId, user);
    if (dto.formats) this.assertFormats(dto.formats);
    await this.repository.update(watchId, {
      ...(dto.formats ? { formats: dto.formats } : {}),
      ...(dto.scope ? { scope: dto.scope } : {}),
      ...(dto.includeMissing !== undefined ? { includeMissing: dto.includeMissing } : {}),
      ...(dto.alertBelowWish !== undefined ? { alertBelowWish: dto.alertBelowWish } : {}),
    });
    const tracks = await this.repository.tracksOf([watchId]);
    for (const track of tracks) {
      const cutoff = dto.cutoffTiers?.[track.mediaKind];
      await this.repository.updateTrack(track.id, {
        ...(cutoff !== undefined ? { cutoffTier: cutoff } : {}),
        ...(dto.pausedUntil !== undefined ? { pausedUntil: dto.pausedUntil ? new Date(dto.pausedUntil) : null } : {}),
      });
    }
    if (watch.kind === 'series' && watch.seriesId !== null) {
      const timeline = await this.view.timeline(watch.seriesId, user);
      await this.syncSeries((await this.repository.find(watchId))!, timeline.volumes, dto.cutoffTiers ?? {});
    }
    return this.present((await this.repository.find(watchId))!);
  }

  async stop(watchId: number, user: RequestUser): Promise<void> {
    await this.owned(watchId, user);
    await this.repository.stop(watchId);
  }

  async events(watchId: number, user: RequestUser): Promise<WatchEvent[]> {
    await this.owned(watchId, user);
    return (await this.repository.events(watchId)).map((event) => ({
      id: event.id,
      kind: event.kind,
      createdAt: event.createdAt.toISOString(),
      payload: event.payload,
    }));
  }

  private async createVolumeWatch(
    userId: number,
    row: SeriesVolumeRow,
    formats: BookRequestMediaKind[],
    options: {
      parentId: number | null;
      scope: WatchRow['scope'];
      alertBelowWish: boolean;
      language: string | null;
      cutoffTiers: FollowSeriesPayload['cutoffTiers'];
      seriesId: number | null;
    },
  ): Promise<number> {
    const now = this.now();
    const today = now.toISOString().slice(0, 10);
    return this.repository.create(
      {
        userId,
        kind: 'book',
        parentId: options.parentId,
        seriesId: options.seriesId,
        volumeId: row.id,
        title: row.title,
        formats,
        scope: options.scope,
        alertBelowWish: options.alertBelowWish,
        language: options.language,
      },
      formats.map((mediaKind) => {
        const releaseDate = mediaKind === 'audiobook' ? (row.audioReleaseDate ?? row.releaseDate) : row.releaseDate;
        const chip = mediaKind === 'ebook' ? row.ebook : row.audiobook;
        const state = chip.state === 'out' ? 'released' : stateFromDate(releaseDate, today);
        return {
          mediaKind,
          state,
          releaseDate,
          cutoffTier: options.cutoffTiers?.[mediaKind] ?? null,
          nextSearchAt: nextSearchAt(state === 'released' ? (releaseDate ?? today) : releaseDate, now),
        };
      }),
    );
  }

  private async owned(watchId: number, user: RequestUser): Promise<WatchRow> {
    const watch = await this.repository.find(watchId);
    if (!watch || watch.userId !== user.id || watch.stoppedAt) throw new NotFoundException('Watch not found');
    return watch;
  }

  private assertFormats(formats: BookRequestMediaKind[]): void {
    if (formats.length === 0) throw new BadRequestException('Pick at least one format');
  }

  private async present(watch: WatchRow): Promise<Watch> {
    return (await this.presentMany([watch]))[0]!;
  }

  private async presentMany(rows: WatchRow[]): Promise<Watch[]> {
    const tracks = await this.repository.tracksOf(rows.map((row) => row.id));
    const statuses = await this.repository.requestStatuses(tracks.map((track) => track.requestId).filter((id): id is number => id !== null));
    const children = new Map<number, number>();
    for (const row of rows) if (row.parentId !== null) children.set(row.parentId, (children.get(row.parentId) ?? 0) + 1);
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      title: row.title,
      authorName: row.authorName,
      seriesId: row.seriesId,
      volumeId: row.volumeId,
      parentId: row.parentId,
      formats: row.formats,
      scope: row.scope,
      includeMissing: row.includeMissing,
      alertBelowWish: row.alertBelowWish,
      language: row.language,
      createdAt: row.createdAt.toISOString(),
      tracks: tracks.filter((track) => track.watchId === row.id).map((track) => this.presentTrack(track, statuses)),
      children: children.get(row.id) ?? 0,
    }));
  }

  private presentTrack(track: TrackRow, statuses: Map<number, { status: string }>): WatchTrack {
    return {
      id: track.id,
      mediaKind: track.mediaKind,
      state: track.state,
      cutoffTier: track.cutoffTier,
      releaseDate: track.releaseDate,
      lastSearchedAt: track.lastSearchedAt?.toISOString() ?? null,
      nextSearchAt: track.nextSearchAt?.toISOString() ?? null,
      requestId: track.requestId,
      requestStatus: track.requestId !== null ? ((statuses.get(track.requestId)?.status ?? null) as WatchTrack['requestStatus']) : null,
      satisfiedBookId: track.satisfiedBookId,
      pausedUntil: track.pausedUntil?.toISOString() ?? null,
    };
  }
}
