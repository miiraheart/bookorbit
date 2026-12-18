import { BadRequestException, ConflictException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { BookCard, GoodreadsShelfItem, GoodreadsStoredItem } from '@bookorbit/types';

import type { LibraryScopeService } from '../../common/library-scope/library-scope.service';
import type { RequestUser } from '../../common/types/request-user';
import { pushVerdict } from './goodreads-push-verdict';
import type { GoodreadsReadSyncService } from './goodreads-read-sync.service';
import type { GoodreadsSyncService } from './goodreads-sync.service';
import { GoodreadsService, parseGoodreadsSource } from './goodreads.service';
import type { GoodreadsItemsRepository } from './goodreads-items.repository';
import type { GoodreadsRepository, GoodreadsSourceRow, IncomingItem } from './goodreads.repository';

const user = { id: 7, isSuperuser: false } as RequestUser;
const NOW = Date.parse('2026-12-17T12:00:00.000Z');

function pushed(overrides: Partial<GoodreadsShelfItem>): GoodreadsShelfItem {
  return {
    key: '1',
    goodreadsId: '1',
    title: 'Title',
    authors: ['Author'],
    rating: null,
    isbn13: null,
    coverUrl: null,
    readAt: null,
    shelves: ['to-read'],
    bookIds: [],
    ...overrides,
  };
}

function stored(key: string, bookIds: number[] = []): { item: GoodreadsStoredItem; isNew: boolean } {
  return { item: { ...pushed({ key, goodreadsId: key, bookIds }), source: 'me', firstSeenAt: '2026-12-01T00:00:00.000Z' }, isNew: false };
}

function sourceRow(overrides: Partial<GoodreadsSourceRow> = {}): GoodreadsSourceRow {
  const at = new Date(NOW);
  return {
    id: 1,
    userId: 7,
    slug: 'me',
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
    addedAt: at,
    updatedAt: at,
    ...overrides,
  };
}

describe('parseGoodreadsSource', () => {
  it('reads profile links, list links and bare ids', () => {
    expect(parseGoodreadsSource('https://www.goodreads.com/user/show/152291144-miiraheart')).toEqual({ kind: 'user', ref: '152291144' });
    expect(parseGoodreadsSource('goodreads.com/review/list/42?shelf=read')).toEqual({ kind: 'user', ref: '42' });
    expect(parseGoodreadsSource('https://www.goodreads.com/list/show/1.Best_Books_Ever')).toEqual({ kind: 'list', ref: '1' });
    expect(parseGoodreadsSource(' 77 ')).toEqual({ kind: 'user', ref: '77' });
  });

  it('refuses anything else', () => {
    expect(() => parseGoodreadsSource('https://example.com/list/show/1')).toThrow(BadRequestException);
  });
});

describe('pushVerdict', () => {
  it('lets a small source shrink freely, and any source lose up to half', () => {
    expect(pushVerdict(19, 0, false)).toBe('accept');
    expect(pushVerdict(600, 300, false)).toBe('accept');
  });

  it('refuses a push that drops more than half of a source of 20 books or more, however often it comes, until a person confirms it', () => {
    expect(pushVerdict(600, 0, false)).toBe('refuse');
    expect(pushVerdict(600, 0, false)).toBe('refuse');
    expect(pushVerdict(600, 12, true)).toBe('accept');
  });
});

describe('GoodreadsService', () => {
  let repo: {
    source: ReturnType<typeof vi.fn>;
    ensureOwnSource: ReturnType<typeof vi.fn>;
    page: ReturnType<typeof vi.fn>;
    itemWithRelated: ReturnType<typeof vi.fn>;
    findRequests: ReturnType<typeof vi.fn>;
    presentBookIds: ReturnType<typeof vi.fn>;
    replaceSource: ReturnType<typeof vi.fn>;
    updateSource: ReturnType<typeof vi.fn>;
    adoptName: ReturnType<typeof vi.fn>;
    removeSource: ReturnType<typeof vi.fn>;
    sources: ReturnType<typeof vi.fn>;
    counts: ReturnType<typeof vi.fn>;
  };
  let books: { findCardsByIds: ReturnType<typeof vi.fn> };
  let scope: { visibleIdsOrAll: ReturnType<typeof vi.fn> };
  let sync: { request: ReturnType<typeof vi.fn>; latestRun: ReturnType<typeof vi.fn> };
  let readSync: { afterOwnPush: ReturnType<typeof vi.fn> };
  let service: GoodreadsService;

  beforeEach(() => {
    repo = {
      source: vi.fn(() => Promise.resolve(sourceRow())),
      ensureOwnSource: vi.fn(() => Promise.resolve(sourceRow())),
      page: vi.fn(() => Promise.resolve({ total: 0, items: [] })),
      itemWithRelated: vi.fn(() => Promise.resolve(null)),
      findRequests: vi.fn(() => Promise.resolve(new Map())),
      presentBookIds: vi.fn((ids: number[]) => Promise.resolve(new Set(ids))),
      replaceSource: vi.fn(() => Promise.resolve('accepted')),
      updateSource: vi.fn(() => Promise.resolve()),
      adoptName: vi.fn(() => Promise.resolve()),
      removeSource: vi.fn(() => Promise.resolve(true)),
      addSource: vi.fn(() => Promise.resolve(true)),
      sources: vi.fn(() => Promise.resolve([sourceRow()])),
      counts: vi.fn(() => Promise.resolve({ sources: [], shelves: [] })),
    };
    books = { findCardsByIds: vi.fn((_user: RequestUser, ids: number[]) => Promise.resolve(ids.map((id) => ({ id }) as BookCard))) };
    scope = { visibleIdsOrAll: vi.fn(() => Promise.resolve([3])) };
    sync = { request: vi.fn(() => Promise.resolve(null)), latestRun: vi.fn(() => Promise.resolve(null)) };
    readSync = { afterOwnPush: vi.fn(() => Promise.resolve()) };
    service = new GoodreadsService(
      repo as unknown as GoodreadsRepository,
      repo as unknown as GoodreadsItemsRepository,
      books as never,
      scope as unknown as LibraryScopeService,
      sync as unknown as GoodreadsSyncService,
      readSync as unknown as GoodreadsReadSyncService,
    );
    service.now = () => NOW;
  });

  it('shows her own source before the first sync, without storing it', async () => {
    repo.sources.mockResolvedValue([]);
    const overview = await service.getOverview(7);
    expect(overview.total).toBe(0);
    expect(overview.sources.map((source) => [source.id, source.own, source.total, source.syncEngine])).toEqual([['me', true, 0, 'script']]);
    expect(repo.ensureOwnSource).not.toHaveBeenCalled();
  });

  it('shows the newest app pass and words an app error by its code, a script error by its message', async () => {
    const retryAt = new Date(NOW + 60_000);
    sync.latestRun.mockResolvedValue({
      id: 4,
      status: 'paused',
      sourcesDone: 1,
      sourcesTotal: 2,
      sourcesFailed: 0,
      retryAt,
      errorCode: null,
      finishedAt: null,
    });
    repo.sources.mockResolvedValue([
      sourceRow({ lastErrorMessage: 'HTTP 503' }),
      sourceRow({ id: 2, slug: 'list-9', kind: 'list', own: false, syncEngine: 'app', lastErrorCode: 'not_found' }),
    ]);
    const overview = await service.getOverview(7);
    expect(overview.run).toEqual({
      id: 4,
      status: 'paused',
      sourcesDone: 1,
      sourcesTotal: 2,
      sourcesFailed: 0,
      retryAt: retryAt.toISOString(),
      errorCode: null,
      finishedAt: null,
    });
    expect(overview.sources.map((source) => [source.lastError, source.lastErrorCode])).toEqual([
      ['HTTP 503', null],
      ['not_found', 'not_found'],
    ]);
  });

  it('orders Goodreads shelves before custom ones, and tells who syncs each source', async () => {
    repo.sources.mockResolvedValue([sourceRow(), sourceRow({ id: 2, slug: 'list-9', kind: 'list', own: false, name: 'List 9', syncEngine: 'app' })]);
    repo.counts.mockResolvedValue({
      sources: [{ sourceId: 1, total: 3, newCount: 1 }],
      shelves: [
        { sourceId: 1, shelf: 'favourites', total: 1, newCount: 0 },
        { sourceId: 1, shelf: 'read', total: 1, newCount: 0 },
        { sourceId: 1, shelf: 'currently-reading', total: 1, newCount: 1 },
      ],
    });
    const overview = await service.getOverview(7);
    expect(overview.total).toBe(3);
    expect(overview.sources[0]?.shelves.map((shelf) => shelf.name)).toEqual(['currently-reading', 'read', 'favourites']);
    expect(overview.sources.map((source) => [source.id, source.syncEngine, source.total])).toEqual([
      ['me', 'script', 3],
      ['list-9', 'app', 0],
    ]);
  });

  it('attaches the newest request per kind, the newer one as the row request', async () => {
    repo.page.mockResolvedValue({ total: 2, items: [stored('a'), stored('b')] });
    repo.findRequests.mockResolvedValue(new Map([['b', { ebook: { id: 42, status: 'pending' }, audiobook: { id: 57, status: 'approved' } }]]));
    const page = await service.listItems(user, { shelf: 'to-read' });
    expect(page.items.find((row) => row.key === 'b')?.request).toEqual({ id: 57, status: 'approved' });
    expect(page.items.find((row) => row.key === 'a')).toMatchObject({ request: null, requests: {} });
  });

  it('asks for the cards of every owned copy on the page once, in row order, as the caller', async () => {
    repo.page.mockResolvedValue({ total: 3, items: [stored('a', [2444, 2611, 4124]), stored('b', [2611, 9]), stored('c')] });
    const page = await service.listItems(user, { shelf: 'to-read' });
    expect(books.findCardsByIds).toHaveBeenCalledTimes(1);
    expect(books.findCardsByIds).toHaveBeenCalledWith(user, [2444, 2611, 4124, 9]);
    expect(page.cards.map((card) => card.id)).toEqual([2444, 2611, 4124, 9]);
  });

  it('sends no cards and asks for none when nothing on the page is owned', async () => {
    repo.page.mockResolvedValue({ total: 1, items: [stored('a')] });
    expect((await service.listItems(user, { shelf: 'to-read' })).cards).toEqual([]);
    expect(books.findCardsByIds).not.toHaveBeenCalled();
  });

  it('refuses an unknown source or key', async () => {
    repo.source.mockResolvedValue(null);
    await expect(service.getItem(user, 'list-1', 'a')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.listItems(user, { source: 'list-1', shelf: 'list' })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('keeps only copies that are present books in libraries the user may see', async () => {
    repo.presentBookIds.mockResolvedValue(new Set([3]));
    await service.replaceSnapshot(user, {
      items: [pushed({ key: 'a', bookIds: [3, 3, 99], shelves: ['read', 'read'], rating: 0, readAt: '2024-05-01' })],
    });
    expect(repo.presentBookIds).toHaveBeenCalledWith([3, 99], [3]);
    const sent = repo.replaceSource.mock.calls[0]?.[2] as IncomingItem[];
    expect(sent).toEqual([expect.objectContaining({ key: 'a', bookIds: [3], shelves: ['read'], rating: null, readAt: '2024-05-01' })]);
  });

  it('runs the read sync after an accepted push of her own shelves only, never after a refused push or a member’s', async () => {
    await service.replaceSnapshot(user, { items: [pushed({ key: 'a', bookIds: [3], shelves: ['read'] })] });
    expect(readSync.afterOwnPush).toHaveBeenCalledWith(7);
    readSync.afterOwnPush.mockClear();
    repo.source.mockResolvedValue(sourceRow({ id: 2, slug: 'user-9', own: false }));
    await service.replaceSnapshot(user, { source: 'user-9', items: [pushed({ key: 'b', bookIds: [], shelves: ['read'] })] });
    repo.replaceSource.mockResolvedValue('refused');
    await expect(service.replaceSnapshot(user, { items: [] })).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(readSync.afterOwnPush).not.toHaveBeenCalled();
  });

  it('records a failed sync without touching the books it had', async () => {
    await service.replaceSnapshot(user, { error: 'HTTP 503' });
    expect(repo.replaceSource).not.toHaveBeenCalled();
    expect(repo.updateSource).toHaveBeenCalledWith(1, expect.objectContaining({ lastErrorMessage: 'HTTP 503' }));
  });

  it('answers 422 when the push looks like a broken page, so the script records the error', async () => {
    repo.replaceSource.mockResolvedValue('refused');
    await expect(service.replaceSnapshot(user, { items: [] })).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('refuses a push for a source the app syncs, so the script and the app never both write it', async () => {
    repo.source.mockResolvedValue(sourceRow({ id: 2, slug: 'list-9', own: false, syncEngine: 'app' }));
    await expect(service.replaceSnapshot(user, { source: 'list-9', items: [] })).rejects.toBeInstanceOf(ConflictException);
    expect(repo.replaceSource).not.toHaveBeenCalled();
  });

  it('gives a followed list to the app and reads it at once; a followed member stays with the script', async () => {
    repo.source.mockResolvedValue(null);
    await service.addSource(7, { url: 'https://www.goodreads.com/list/show/264.Books_That_Everyone_Should_Read' });
    expect(repo.addSource.mock.calls[0]![1]).toMatchObject({ slug: 'list-264', syncEngine: 'app' });
    expect(sync.request).toHaveBeenCalledWith(7, 'source-added');
    sync.request.mockClear();
    await service.addSource(7, { url: 'https://www.goodreads.com/user/show/99-someone' });
    expect(repo.addSource.mock.calls[1]![1]).toMatchObject({ slug: 'user-99', syncEngine: 'script' });
    expect(sync.request).not.toHaveBeenCalled();
  });

  it('starts an app pass when she asks for a sync, beside the request the script reads', async () => {
    await service.requestSync(7);
    expect(repo.updateSource).toHaveBeenCalledWith(1, expect.objectContaining({ syncRequestedAt: expect.any(Date) }));
    expect(sync.request).toHaveBeenCalledWith(7, 'manual');
  });

  it('refuses removing her own shelves, and her own account as a followed member', async () => {
    await expect(service.removeSource(7, 'me')).rejects.toBeInstanceOf(BadRequestException);
    repo.source.mockResolvedValueOnce(sourceRow({ ref: '424242' }));
    await expect(service.addSource(7, { url: '424242' })).rejects.toBeInstanceOf(ConflictException);
  });
});
