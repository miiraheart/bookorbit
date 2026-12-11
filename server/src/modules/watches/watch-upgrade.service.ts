import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { NotificationType, rankOwnedCopy, type BookDeletionAuditMeta, type ReleaseTier, type WatchUpgrade } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { AuthService } from '../auth/auth.service';
import { BookService } from '../book/book.service';
import { BookLinkService } from '../book-link/book-link.service';
import { ReadAloudPairService } from '../read-aloud-pairs/read-aloud-pair.service';
import { ReadAloudPairsRepository } from '../read-aloud-pairs/read-aloud-pairs.repository';
import { UserBookStatusService } from '../user-book-status/user-book-status.service';
import { AlertBatch } from './watch-alerts';
import { betterRank, ownedBelowWish, upgradeFor, type FoundRelease } from './watch-steps';
import { WatchesRepository, type TrackRow, type WatchRow } from './watches.repository';
import { WatchUpgradesRepository, type ShelfCopy } from './watch-upgrades.repository';

/** The tier a copy on the shelf reaches, counted like release tiers (0 is the best), or null. */
export function shelfTier(copy: ShelfCopy, tiers: readonly ReleaseTier[]): number | null {
  const rank = rankOwnedCopy(copy, tiers);
  return rank === null ? null : rank - 1;
}

/** The best copy among several, by a profile's tiers; the first one when none fits a tier. */
export function bestCopy(copies: ShelfCopy[], tiers: readonly ReleaseTier[]): { copy: ShelfCopy; rank: number | null } | null {
  let best: { copy: ShelfCopy; rank: number | null } | null = null;
  for (const copy of copies) {
    const rank = shelfTier(copy, tiers);
    if (!best || betterRank(rank, best.rank)) best = { copy, rank };
  }
  return best;
}

/**
 * Better editions: when one lands beside the copy a track was upgrading from, her reading status,
 * collections (Next Up among them), read-along pairing and the edition link move to the new copy,
 * and she is asked whether to remove the old one. Nothing is deleted until she says so.
 */
@Injectable()
export class WatchUpgradeService {
  private readonly logger = new Logger(WatchUpgradeService.name);

  constructor(
    private readonly repository: WatchUpgradesRepository,
    private readonly watches: WatchesRepository,
    private readonly auth: AuthService,
    private readonly statuses: UserBookStatusService,
    private readonly pairs: ReadAloudPairsRepository,
    private readonly pairing: ReadAloudPairService,
    private readonly links: BookLinkService,
    private readonly books: BookService,
  ) {}

  /**
   * A track whose volume is on the shelf in its format: owned when the best copy meets the wish,
   * else `owned_below`, still looked for, from that copy. A copy better than the one a track was
   * upgrading from is an upgrade that landed. False when no copy of the format is found (a volume
   * covered by an omnibus, for one).
   */
  async settleShelf(
    watch: WatchRow,
    track: TrackRow,
    bookIds: number[],
    tiers: readonly ReleaseTier[],
    batch: AlertBatch,
    now: Date,
  ): Promise<boolean> {
    const copies = (await this.repository.shelfCopies([...new Set(bookIds)])).filter((copy) => copy.mediaKind === track.mediaKind);
    const best = bestCopy(copies, tiers);
    if (!best) return false;
    const from = track.upgradeFromBookId !== null ? copies.find((copy) => copy.bookId === track.upgradeFromBookId) : undefined;
    if (track.state === 'owned_below' && from && from.bookId !== best.copy.bookId && betterRank(best.rank, shelfTier(from, tiers))) {
      await this.landed(watch, track, from.bookId, best.copy.bookId, batch);
    }
    // Judged against the wish she set, not the tier patience moved down to: a copy taken after
    // waiting is kept, and the better one is still looked for.
    const below = ownedBelowWish(best.rank, watch.cutoffTiers[track.mediaKind] ?? track.cutoffTier, tiers.length);
    await this.watches.updateTrack(track.id, {
      state: below ? 'owned_below' : 'owned',
      satisfiedBookId: best.copy.bookId,
      upgradeFromBookId: below ? best.copy.bookId : null,
      nextSearchAt: below ? (track.state === 'owned_below' ? track.nextSearchAt : now) : null,
    });
    return true;
  }

  /** A search for a track upgrading a copy: alerts when a release beats it. Never downloads on its own. */
  async offerUpgrade(
    watch: WatchRow,
    track: TrackRow,
    found: FoundRelease[],
    tiers: readonly ReleaseTier[],
    minScore: number,
    batch: AlertBatch,
    actionUrl: string,
  ): Promise<void> {
    if (track.upgradeFromBookId === null) return;
    const [copy] = await this.repository.shelfCopies([track.upgradeFromBookId]);
    const release = upgradeFor(found, copy ? shelfTier(copy, tiers) : null, minScore);
    if (!release) return;
    await this.watches.seeRelease(track.id, release.key, release.title, release.tier);
    batch.add({
      userId: watch.userId,
      group: `upgrades:${watch.userId}`,
      type: NotificationType.WatchUpgradeAvailable,
      line: `${watch.title} (${track.mediaKind}): ${release.title}`,
      dedupeKey: `upgrade:${track.id}:${release.tier}`,
      watchId: watch.id,
      trackId: track.id,
      actionUrl,
      title: (count) => (count === 1 ? 'Better edition available' : `${count} better editions available`),
      meta: { watchId: watch.id, mediaKind: track.mediaKind, bookId: track.upgradeFromBookId, tier: release.tier },
    });
  }

  /** Records the landing once, moves what belongs to the reader, and queues the question. */
  async landed(watch: WatchRow, track: TrackRow, oldBookId: number, newBookId: number, batch: AlertBatch): Promise<void> {
    const id = await this.repository.record(watch.userId, track.id, oldBookId, newBookId);
    if (id === null) return;
    const user = await this.auth.findActingUser(watch.userId);
    const moved: string[] = [];
    const step = async (name: string, run: () => Promise<boolean>) => {
      try {
        if (await run()) moved.push(name);
      } catch (error) {
        this.logger.warn(
          `[watches.upgrade] [fail] upgradeId=${id} step=${name} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - step skipped`,
        );
      }
    };
    await step('link', async () => ['linked', 'already_linked'].includes(await this.links.linkSameWork(oldBookId, newBookId, watch.userId)));
    await step('status', () => this.moveStatus(watch.userId, oldBookId, newBookId));
    await step('collections', async () => (await this.repository.moveCollections(watch.userId, oldBookId, newBookId)) > 0);
    if (user) await step('readAlong', () => this.movePairing(oldBookId, newBookId, user));
    await this.repository.setMoved(id, moved);
    batch.add({
      userId: watch.userId,
      group: `upgrades:${watch.userId}`,
      type: NotificationType.WatchUpgradeLanded,
      line: `${watch.title} (${track.mediaKind})`,
      dedupeKey: `upgrade-landed:${id}`,
      watchId: watch.id,
      trackId: track.id,
      actionUrl: '/my-series',
      title: (count) =>
        count === 1 ? 'Better edition in your library: remove the old copy?' : `${count} better editions in your library: remove the old copies?`,
      meta: { watchId: watch.id, upgradeId: id, oldBookId, newBookId },
    });
  }

  async pending(user: RequestUser): Promise<WatchUpgrade[]> {
    return (await this.repository.pending(user.id)).map((row) => ({
      id: row.id,
      status: row.status,
      oldBookId: row.oldBookId,
      oldTitle: row.oldTitle,
      newBookId: row.newBookId,
      newTitle: row.newTitle,
      moved: row.moved,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async keep(id: number, user: RequestUser): Promise<void> {
    await this.mine(id, user);
    await this.repository.answer(id, 'kept');
  }

  /** Her answer "remove the old copy": the old book is deleted like any book she deletes by hand. */
  async remove(id: number, user: RequestUser): Promise<BookDeletionAuditMeta> {
    const row = await this.mine(id, user);
    // Deleting an ebook an audiobook still reads along with would break that pairing.
    if ((await this.pairs.resolvePairs()).some((entry) => entry.pair.ebookBookId === row.oldBookId)) {
      throw new ConflictException('The old copy is still the read-along ebook of an audiobook. Pair that audiobook with the new copy first.');
    }
    const ids = await this.books.resolveSelectionToIds({ bookIds: [row.oldBookId] }, user, 'editor');
    const result = await this.books.deleteBooks(ids, user);
    await this.repository.answer(id, 'removed');
    return result;
  }

  private async mine(id: number, user: RequestUser) {
    const row = await this.repository.find(id);
    if (!row || row.userId !== user.id || row.status !== 'pending') throw new NotFoundException('Upgrade not found');
    return row;
  }

  private async moveStatus(userId: number, oldBookId: number, newBookId: number): Promise<boolean> {
    const found = await this.statuses.findByBookIds(userId, [oldBookId, newBookId]);
    const old = found.get(oldBookId);
    if (!old || old.status === 'unread' || (found.get(newBookId) && found.get(newBookId)!.status !== 'unread')) return false;
    await this.statuses.updateManual(userId, newBookId, {
      status: old.status,
      startedAt: old.startedAt ? new Date(old.startedAt) : null,
      finishedAt: old.finishedAt ? new Date(old.finishedAt) : null,
    });
    return true;
  }

  /** An old audiobook's read-along ebook is paired with the new audiobook. */
  /**
   * Read-along moves with the copy: an old audiobook's ebook is paired with the new audiobook, and
   * an audiobook paired with the old ebook is paired with the new ebook's EPUB.
   */
  private async movePairing(oldBookId: number, newBookId: number, user: RequestUser): Promise<boolean> {
    const [asAudio] = await this.pairs.resolvePairs([oldBookId]);
    if (asAudio) {
      const { ebookBookId, ebookFileId, language } = asAudio.pair;
      await this.pairing.pair(newBookId, { ebookBookId, ebookFileId, ...(language ? { language } : {}) }, user);
      return true;
    }
    const asEbook = (await this.pairs.resolvePairs()).filter((entry) => entry.pair.ebookBookId === oldBookId);
    const epub = asEbook.length ? await this.repository.epubFileId(newBookId) : null;
    if (epub === null) return false;
    for (const { pair } of asEbook) {
      await this.pairing.pair(
        pair.audiobookBookId,
        { ebookBookId: newBookId, ebookFileId: epub, ...(pair.language ? { language: pair.language } : {}) },
        user,
      );
    }
    return true;
  }
}
