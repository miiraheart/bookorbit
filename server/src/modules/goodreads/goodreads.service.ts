import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import {
  GOODREADS_OWN_SOURCE_ID,
  type GoodreadsItemDetail,
  type GoodreadsOverview,
  type GoodreadsShelfPage,
  type GoodreadsShelfSummary,
  type GoodreadsSourceSummary,
  type GoodreadsStoredItem,
} from '@bookorbit/types';

import { LibraryScopeService } from '../../common/library-scope/library-scope.service';
import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { BookService } from '../book/book.service';
import type { AddGoodreadsSourceDto, ListGoodreadsItemsDto, ReplaceGoodreadsSnapshotDto } from './dto';
import { loadShelfCards } from './goodreads-cards';
import { pushVerdict } from './goodreads-push-verdict';
import { requestKey, shelfRow } from './goodreads-requests';
import { GoodreadsReadSyncService } from './goodreads-read-sync.service';
import { GoodreadsSyncService } from './goodreads-sync.service';
import { GoodreadsItemsRepository, type ShelfCounts, type SourceCounts } from './goodreads-items.repository';
import { GoodreadsRepository, type GoodreadsSourceRow, type IncomingItem } from './goodreads.repository';

/** Goodreads' own shelves first, in reading order; any custom shelf follows alphabetically. */
const SHELF_ORDER = ['currently-reading', 'read-next', 'to-read', 'next-in-series', 'read'];
const DEFAULT_LIMIT = 50;
const MAX_SOURCES = 30;

function shelfRank(name: string): number {
  const index = SHELF_ORDER.indexOf(name);
  return index === -1 ? SHELF_ORDER.length : index;
}

/** A profile or list link, or a bare member id. Anything else is refused before it reaches the sync job. */
export function parseGoodreadsSource(url: string): { kind: 'user' | 'list'; ref: string } {
  const value = url.trim();
  if (/^\d{1,12}$/.test(value)) return { kind: 'user', ref: value };
  const list = /goodreads\.com\/list\/show\/(\d{1,12})/i.exec(value);
  if (list) return { kind: 'list', ref: list[1] };
  const user = /goodreads\.com\/(?:user\/show|review\/list)\/(\d{1,12})/i.exec(value);
  if (user) return { kind: 'user', ref: user[1] };
  throw new BadRequestException('Paste a Goodreads profile or list link (goodreads.com/user/show/... or goodreads.com/list/show/...)');
}

/** `YYYY-MM-DD` from what the sync job sends, or null. */
function readDate(value: string | null | undefined): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value ?? '');
  return match && !Number.isNaN(Date.parse(match[1])) ? match[1] : null;
}

function summarize(row: GoodreadsSourceRow, total: SourceCounts | undefined, shelves: ShelfCounts[]): GoodreadsSourceSummary {
  const summaries: GoodreadsShelfSummary[] = shelves
    .map((entry) => ({ name: entry.shelf, count: entry.total, newCount: entry.newCount }))
    .sort((a, b) => shelfRank(a.name) - shelfRank(b.name) || a.name.localeCompare(b.name));
  return {
    id: row.slug,
    kind: row.kind as GoodreadsSourceSummary['kind'],
    ref: row.ref,
    name: row.name,
    own: row.own,
    addedAt: row.addedAt.toISOString(),
    lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
    previousSyncedAt: row.previousSyncedAt?.toISOString() ?? null,
    lastError: row.lastErrorMessage ?? (row.lastErrorCode ? row.lastErrorCode : null),
    lastErrorCode: row.lastErrorMessage ? null : row.lastErrorCode,
    syncEngine: row.syncEngine as GoodreadsSourceSummary['syncEngine'],
    total: total?.total ?? 0,
    newCount: total?.newCount ?? 0,
    shelves: summaries,
  };
}

/** Before the first write a user has no source row; her own source is shown all the same. */
function unsavedOwnSource(userId: number, now: Date): GoodreadsSourceRow {
  return {
    id: 0,
    userId,
    slug: GOODREADS_OWN_SOURCE_ID,
    kind: 'user',
    ref: null,
    name: 'My shelves',
    nameLocked: false,
    own: true,
    syncEngine: 'script',
    readingStateMode: 'on',
    baselineAt: null,
    lastSyncedAt: null,
    previousSyncedAt: null,
    lastErrorCode: null,
    lastErrorMessage: null,
    lastErrorAt: null,
    syncRequestedAt: null,
    readSyncConfirmedAt: null,
    addedAt: now,
    updatedAt: now,
  };
}

function latest(dates: (Date | null)[]): string | null {
  const times = dates.filter((date): date is Date => date !== null).map((date) => date.getTime());
  return times.length > 0 ? new Date(Math.max(...times)).toISOString() : null;
}

@Injectable()
export class GoodreadsService {
  private readonly logger = new Logger(GoodreadsService.name);
  /** Swapped in tests to pin the clock. */
  now: () => number = () => Date.now();

  constructor(
    private readonly repo: GoodreadsRepository,
    private readonly items: GoodreadsItemsRepository,
    private readonly bookService: BookService,
    private readonly libraryScope: LibraryScopeService,
    private readonly sync: GoodreadsSyncService,
    private readonly readSync: GoodreadsReadSyncService,
  ) {}

  private async sourceOf(userId: number, slug: string): Promise<GoodreadsSourceRow> {
    const source = await this.repo.source(userId, slug);
    if (source) return source;
    if (slug === GOODREADS_OWN_SOURCE_ID) return unsavedOwnSource(userId, new Date(this.now()));
    throw new NotFoundException(`Unknown Goodreads source ${slug}`);
  }

  async getOverview(userId: number): Promise<GoodreadsOverview> {
    const [stored, counts, run] = await Promise.all([this.repo.sources(userId), this.items.counts(userId, this.now()), this.sync.latestRun(userId)]);
    const rows = stored.some((row) => row.own) ? stored : [unsavedOwnSource(userId, new Date(this.now())), ...stored];
    const sources = rows.map((row) =>
      summarize(
        row,
        counts.sources.find((entry) => entry.sourceId === row.id),
        counts.shelves.filter((entry) => entry.sourceId === row.id),
      ),
    );
    return {
      lastSyncedAt: latest(rows.map((row) => row.lastSyncedAt)),
      syncRequestedAt: latest(rows.map((row) => row.syncRequestedAt)),
      total: counts.sources.reduce((sum, entry) => sum + entry.total, 0),
      sources,
      run: run && {
        id: run.id,
        status: run.status,
        sourcesDone: run.sourcesDone,
        sourcesTotal: run.sourcesTotal,
        sourcesFailed: run.sourcesFailed,
        retryAt: run.retryAt?.toISOString() ?? null,
        errorCode: run.errorCode,
        finishedAt: run.finishedAt?.toISOString() ?? null,
      },
    };
  }

  async listItems(user: RequestUser, query: ListGoodreadsItemsDto): Promise<GoodreadsShelfPage> {
    const source = await this.sourceOf(user.id, query.source ?? GOODREADS_OWN_SOURCE_ID);
    const page = await this.items.page({
      userId: user.id,
      source,
      shelf: query.shelf,
      q: query.q?.trim() ?? '',
      sort: query.sort ?? 'newest',
      offset: query.offset ?? 0,
      limit: query.limit ?? DEFAULT_LIMIT,
      now: this.now(),
    });
    const items = page.items.map((entry) => entry.item);
    return { total: page.total, items: await this.toRows(user.id, page.items), cards: await loadShelfCards(this.bookService, user, items) };
  }

  async getItem(user: RequestUser, sourceId: string, key: string): Promise<GoodreadsItemDetail> {
    const source = await this.repo.source(user.id, sourceId);
    const found = source ? await this.items.itemWithRelated(user.id, source, key, this.now()) : null;
    if (!found) throw new NotFoundException(`Unknown Goodreads book ${sourceId}/${key}`);
    const entries = [found, ...found.related];
    const rows = await this.toRows(user.id, entries);
    return {
      item: rows[0]!,
      related: rows.slice(1),
      cards: await loadShelfCards(
        this.bookService,
        user,
        entries.map((entry) => entry.item),
      ),
    };
  }

  private async toRows(userId: number, entries: { item: GoodreadsStoredItem; isNew: boolean }[]) {
    const requests = await this.items.findRequests(
      userId,
      entries.map((entry) => requestKey(entry.item)),
    );
    return entries.map((entry) => shelfRow(entry.item, requests, entry.isNew));
  }

  /** The sync job's push for one source: its books, or only an error that keeps the books it had. */
  async replaceSnapshot(user: RequestUser, dto: ReplaceGoodreadsSnapshotDto): Promise<GoodreadsOverview> {
    const startedAt = this.now();
    const slug = dto.source ?? GOODREADS_OWN_SOURCE_ID;
    const source = slug === GOODREADS_OWN_SOURCE_ID ? await this.repo.ensureOwnSource(user.id) : await this.sourceOf(user.id, slug);
    if (source.syncEngine === 'app') throw new ConflictException(`Goodreads source ${slug} is synced by the app`);
    const now = new Date(startedAt);
    if (dto.sourceName) await this.repo.adoptName(source.id, dto.sourceName.slice(0, 120));
    const ref = dto.sourceRef && source.own && !source.ref ? { ref: dto.sourceRef } : {};

    if (!dto.items) {
      const message = dto.error ? dto.error.slice(0, 500) : null;
      await this.repo.updateSource(source.id, { ...ref, lastErrorMessage: message, lastErrorAt: message ? now : null });
      this.logger.warn(
        `[goodreads.replace_snapshot] [fail] userId=${user.id} source=${sanitizeLogValue(slug)} durationMs=${this.now() - startedAt} errorClass=SyncJobError error="${sanitizeLogValue(message ?? 'no items')}" - goodreads source not read by the sync job`,
      );
      return this.getOverview(user.id);
    }

    const items = await this.incoming(user, dto.items);
    const verdict = await this.repo.replaceSource(
      source.id,
      user.id,
      items,
      now,
      (activeBefore) => pushVerdict(activeBefore, items.length, dto.confirmDrop === true),
      {
        ...ref,
        lastErrorCode: null,
        lastErrorMessage: dto.error ? dto.error.slice(0, 500) : null,
        lastErrorAt: dto.error ? now : null,
      },
    );
    if (verdict === 'refused') {
      this.logger.warn(
        `[goodreads.replace_snapshot] [fail] userId=${user.id} source=${sanitizeLogValue(slug)} durationMs=${this.now() - startedAt} items=${items.length} errorClass=ParseSuspect error="push would drop more than half of the source" - previous books kept`,
      );
      throw new UnprocessableEntityException(
        `parse_suspect: ${items.length} books would replace many more on ${slug}; the previous books were kept. A person must confirm the drop (confirmDrop).`,
      );
    }
    this.logger.log(
      `[goodreads.replace_snapshot] [end] userId=${user.id} source=${sanitizeLogValue(slug)} durationMs=${this.now() - startedAt} items=${items.length} - goodreads shelves replaced`,
    );
    if (source.own) await this.readSync.afterOwnPush(user.id);
    return this.getOverview(user.id);
  }

  /** The pushed books with their keys made unique and their library copies limited to present books this user may see. */
  private async incoming(user: RequestUser, pushed: NonNullable<ReplaceGoodreadsSnapshotDto['items']>): Promise<IncomingItem[]> {
    const libraryIds = await this.libraryScope.visibleIdsOrAll(user);
    const visible = await this.repo.presentBookIds([...new Set(pushed.flatMap((item) => item.bookIds))], libraryIds);
    const byKey = new Map<string, IncomingItem>();
    for (const item of pushed) {
      byKey.set(item.key, {
        key: item.key,
        goodreadsId: item.goodreadsId ?? null,
        title: item.title,
        authors: item.authors,
        rating: item.rating ? item.rating : null,
        isbn13: item.isbn13 ?? null,
        coverUrl: item.coverUrl ?? null,
        readAt: readDate(item.readAt),
        shelves: [...new Set(item.shelves)],
        bookIds: [...new Set(item.bookIds)].filter((id) => visible.has(id)),
      });
    }
    return [...byKey.values()];
  }

  /** Recorded for the sync job, which polls for it and runs within a minute. */
  async requestSync(userId: number): Promise<GoodreadsOverview> {
    const own = await this.repo.ensureOwnSource(userId);
    await this.repo.updateSource(own.id, { syncRequestedAt: new Date(this.now()) });
    await this.sync.request(userId, 'manual');
    return this.getOverview(userId);
  }

  async addSource(userId: number, dto: AddGoodreadsSourceDto): Promise<GoodreadsOverview> {
    const { kind, ref } = parseGoodreadsSource(dto.url);
    const own = await this.repo.source(userId, GOODREADS_OWN_SOURCE_ID);
    if (kind === 'user' && own?.ref === ref) throw new ConflictException('That is your own Goodreads account, already followed');
    const slug = `${kind}-${ref}`;
    if (await this.repo.source(userId, slug)) throw new ConflictException('That Goodreads source is already followed');
    const name = dto.name?.trim();
    const now = new Date(this.now());
    const added = await this.repo.addSource(
      userId,
      {
        userId,
        slug,
        kind,
        ref,
        name: name || (kind === 'list' ? `List ${ref}` : `Member ${ref}`),
        nameLocked: Boolean(name),
        own: false,
        // Followed lists are read by the app; members and her own shelves still by the sync script.
        syncEngine: kind === 'list' ? 'app' : 'script',
        addedAt: now,
      },
      MAX_SOURCES,
      now,
    );
    if (!added) throw new BadRequestException(`At most ${MAX_SOURCES} Goodreads sources`);
    this.logger.log(`[goodreads.add_source] [end] userId=${userId} source=${sanitizeLogValue(slug)} - goodreads source followed`);
    if (kind === 'list') await this.sync.request(userId, 'source-added');
    return this.getOverview(userId);
  }

  async renameSource(userId: number, sourceId: string, name: string): Promise<GoodreadsOverview> {
    const source = await this.repo.source(userId, sourceId);
    if (!source) throw new NotFoundException(`Unknown Goodreads source ${sourceId}`);
    await this.repo.updateSource(source.id, { name: name.trim().slice(0, 120) || source.name, nameLocked: true });
    return this.getOverview(userId);
  }

  async removeSource(userId: number, sourceId: string): Promise<GoodreadsOverview> {
    if (sourceId === GOODREADS_OWN_SOURCE_ID) throw new BadRequestException('Your own Goodreads shelves cannot be removed');
    if (!(await this.repo.removeSource(userId, sourceId))) throw new NotFoundException(`Unknown Goodreads source ${sourceId}`);
    this.logger.log(`[goodreads.remove_source] [end] userId=${userId} source=${sanitizeLogValue(sourceId)} - goodreads source removed`);
    return this.getOverview(userId);
  }
}
