import { BadRequestException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { NotificationType, type AuthorHit, type BookRequestMediaKind, type FollowAuthorPayload, type ReleaseTier } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { HardcoverSeriesClient } from '../series-catalog/hardcover-series.client';
import { SeriesCatalogService } from '../series-catalog/series-catalog.service';
import { sameTitle } from '../series-catalog/series-state';
import { authorWorks, worksToWatch, type AuthorWork } from './author-works';
import { AlertBatch } from './watch-alerts';
import { nextSearchAt, stateFromDate } from './watch-steps';
import { WatchFollowService } from './watch-follow.service';
import { WatchUpgradeService } from './watch-upgrade.service';
import { WatchUpgradesRepository } from './watch-upgrades.repository';
import { WatchesRepository, type WatchRow } from './watches.repository';

/**
 * Author follows: every new book by an author she follows becomes a book watch, with the follow's
 * formats, scope and tiers. Read from Hardcover through the app's own key, never shown or logged.
 */
@Injectable()
export class WatchAuthorService {
  private readonly logger = new Logger(WatchAuthorService.name);
  now = () => new Date();

  constructor(
    private readonly repository: WatchesRepository,
    private readonly shelf: WatchUpgradesRepository,
    private readonly upgrades: WatchUpgradeService,
    private readonly client: HardcoverSeriesClient,
    private readonly catalog: SeriesCatalogService,
    private readonly follows: WatchFollowService,
  ) {}

  async search(query: string): Promise<AuthorHit[]> {
    const apiKey = await this.key();
    const answer = await this.client.searchAuthors(query.trim(), apiKey);
    return this.unwrap(answer);
  }

  async follow(dto: FollowAuthorPayload, user: RequestUser): Promise<number> {
    if (dto.formats.length === 0) throw new BadRequestException('Pick at least one format');
    const apiKey = await this.key();
    const record = this.unwrap(await this.client.authorBooks(dto.slug, apiKey));
    if (!record) throw new NotFoundException('Author not found on Hardcover');
    const existing = await this.repository.activeAuthorFollow(user.id, record.id);
    const settings = {
      formats: dto.formats,
      scope: dto.scope,
      alertBelowWish: dto.alertBelowWish ?? false,
      cutoffTiers: dto.cutoffTiers ?? {},
      patienceDays: dto.patienceDays ?? null,
      language: dto.language ?? null,
    };
    if (existing) {
      await this.follows.update(existing.id, settings, user);
      return existing.id;
    }
    const id = await this.repository.create(
      {
        userId: user.id,
        kind: 'author',
        title: record.name,
        authorName: record.name,
        hardcoverAuthorId: record.id,
        authorSlug: record.slug,
        ...settings,
      },
      [],
    );
    await this.syncWorks((await this.repository.find(id))!, authorWorks(record), null, null);
    return id;
  }

  /** Every author follow, once a day: new books, dates moved, and books that reached the shelf. */
  async syncAll(batch: AlertBatch, tiers: Record<BookRequestMediaKind, readonly ReleaseTier[]>): Promise<void> {
    const follows = await this.repository.activeAuthorFollows();
    if (follows.length === 0) return;
    const apiKey = await this.catalog.apiKey();
    if (!apiKey) return;
    for (const follow of follows) {
      if (!follow.authorSlug) continue;
      const answer = await this.client.authorBooks(follow.authorSlug, apiKey);
      if (!answer.ok) {
        if (answer.reason === 'unauthorized') {
          await this.catalog.tokenRefused();
          return;
        }
        this.logger.warn(`[watches.author] [fail] watchId=${follow.id} - author books not read this pass`);
        continue;
      }
      if (!answer.value) continue;
      try {
        await this.syncWorks(follow, authorWorks(answer.value), batch, tiers);
      } catch (error) {
        this.logger.warn(
          `[watches.author] [fail] watchId=${follow.id} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - author follow skipped`,
        );
      }
    }
  }

  /**
   * One author's works against the follow: new ones become book watches (announced in the batch,
   * none on the first sync), known ones get their dates, and books on the shelf settle their tracks.
   */
  private async syncWorks(
    follow: WatchRow,
    works: AuthorWork[],
    batch: AlertBatch | null,
    tiers: Record<BookRequestMediaKind, readonly ReleaseTier[]> | null,
  ): Promise<void> {
    const now = this.now();
    const today = now.toISOString().slice(0, 10);
    const firstSync = batch === null;
    const fresh = new Set<number>();
    for (const work of works.filter((entry) => entry.releaseDate)) {
      const recorded = await this.repository.recordEvent({
        userId: follow.userId,
        watchId: follow.id,
        kind: 'author_book_seen',
        dedupeKey: `author-book:${follow.id}:${work.hardcoverBookId}`,
      });
      if (recorded) fresh.add(work.hardcoverBookId);
    }
    const children = await this.repository.children(follow.id);
    const byBook = new Map(children.filter((child) => child.hardcoverBookId !== null).map((child) => [child.hardcoverBookId!, child]));
    const shelf = await this.shelf.booksByAuthor(follow.authorName ?? follow.title);
    const owned = (work: { title: string }) => shelf.filter((book) => sameTitle(book.title, work.title)).map((book) => book.bookId);
    const covered = await this.repository.watchedHardcoverBooks(follow.userId);

    for (const work of works) {
      const child = byBook.get(work.hardcoverBookId);
      if (child && (child.releaseDate !== work.releaseDate || child.audioReleaseDate !== work.audioReleaseDate)) {
        await this.repository.update(child.id, { releaseDate: work.releaseDate, audioReleaseDate: work.audioReleaseDate });
      }
    }
    const toWatch = worksToWatch(works, (work) => fresh.has(work.hardcoverBookId), firstSync, today).filter(
      (work) => !byBook.has(work.hardcoverBookId) && !covered.has(work.hardcoverBookId) && owned(work).length === 0,
    );
    for (const work of toWatch) {
      await this.createWorkWatch(follow, work, now);
      batch?.add({
        userId: follow.userId,
        group: `author:${follow.id}`,
        type: NotificationType.WatchNewBook,
        line: `${work.title} (${work.releaseDate})`,
        dedupeKey: `new-book:${follow.id}:hc${work.hardcoverBookId}`,
        watchId: follow.id,
        trackId: null,
        actionUrl: '/following',
        title: (count) => (count === 1 ? `New book by ${follow.title}` : `${count} new books by ${follow.title}`),
        meta: { watchId: follow.id, hardcoverBookId: work.hardcoverBookId },
      });
    }

    if (!batch || !tiers) return;
    for (const child of children.filter((entry) => entry.stoppedAt === null && entry.hardcoverBookId !== null)) {
      const ids = owned(child);
      if (ids.length === 0) continue;
      for (const track of await this.repository.tracksOf([child.id])) {
        if (['owned', 'stopped'].includes(track.state)) continue;
        await this.upgrades.settleShelf(child, track, ids, tiers[track.mediaKind] ?? [], batch, now);
      }
    }
  }

  private async createWorkWatch(follow: WatchRow, work: AuthorWork, now: Date): Promise<void> {
    const today = now.toISOString().slice(0, 10);
    await this.repository.create(
      {
        userId: follow.userId,
        kind: 'book',
        parentId: follow.id,
        title: work.title,
        authorName: follow.authorName,
        hardcoverBookId: work.hardcoverBookId,
        hardcoverSlug: work.slug,
        isbn13: work.isbn13,
        releaseDate: work.releaseDate,
        audioReleaseDate: work.audioReleaseDate,
        formats: follow.formats,
        scope: follow.scope,
        alertBelowWish: follow.alertBelowWish,
        cutoffTiers: follow.cutoffTiers,
        patienceDays: follow.patienceDays,
        language: follow.language,
      },
      follow.formats.map((mediaKind) => {
        const releaseDate = mediaKind === 'audiobook' ? (work.audioReleaseDate ?? work.releaseDate) : work.releaseDate;
        const state = stateFromDate(releaseDate, today);
        return { mediaKind, state, releaseDate, cutoffTier: follow.cutoffTiers[mediaKind] ?? null, nextSearchAt: nextSearchAt(releaseDate, now) };
      }),
    );
  }

  private async key(): Promise<string> {
    const apiKey = await this.catalog.apiKey();
    if (!apiKey) throw new BadRequestException('Hardcover is not set up: add a Hardcover key in the metadata settings to follow authors');
    return apiKey;
  }

  private unwrap<T>(answer: { ok: true; value: T } | { ok: false; reason: 'unauthorized' | 'failed' }): T {
    if (answer.ok) return answer.value;
    if (answer.reason === 'unauthorized') void this.catalog.tokenRefused();
    throw new ServiceUnavailableException('Hardcover did not answer. Try again in a moment.');
  }
}
