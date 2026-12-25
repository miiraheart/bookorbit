import { BadRequestException, ConflictException, ForbiddenException, Logger } from '@nestjs/common';
import { GET_COMPLETE_NEEDS_READ_ALONG_ERROR_CODE, Permission } from '@bookorbit/types';
import type { BookRequestAvailability, BulkRequestHalfResult, BulkRequestItemPayload } from '@bookorbit/types';
import { DatabaseError } from 'pg';

import {
  BULK_ITEM_ATTEMPTS,
  BULK_ITEM_FAILED_MESSAGE,
  BULK_MAX_WAIT_MS,
  BULK_MIN_GAP_MS,
  BULK_OUTAGE_ALERT_MS,
  BULK_OUTAGE_LIMIT_MS,
  BULK_PROGRESS_DEADLINE_MS,
  BULK_RETRY_MS,
  BookRequestBulkService,
} from './book-request-bulk.service';

const USER = { id: 7 } as never;
/** Allowed to get books complete: requests and read-alongs. */
const READ_ALONG_USER = { id: 7, isSuperuser: false, permissions: [Permission.BookRequestAccess, Permission.LibraryGenerateReadAloud] } as never;
const none: BookRequestAvailability = { ownedBookId: null, existingRequestId: null, existingRequestStatus: null, alreadySubscribed: false };

interface FakeItem {
  id: number;
  batchId: number;
  position: number;
  payload: BulkRequestItemPayload;
  status: 'queued' | 'running' | 'done';
  halves: BulkRequestHalfResult[];
  completionId: number | null;
}

/** The queue in memory, with a clock the service sleeps on, and a log of when each search ran. */
function setup(options: { availability?: (title: string, kind: string) => BookRequestAvailability; searchMs?: number } = {}) {
  let clock = 0;
  let nextRequestId = 100;
  const batches = new Map<
    number,
    {
      id: number;
      userId: number;
      action: 'ebook' | 'audiobook' | 'both' | 'complete';
      stoppedReason: string | null;
      outageSince: Date | null;
      createdAt: Date;
    }
  >();
  const items: FakeItem[] = [];
  const searches: { requestId: number; title: string; start: number; end: number; bulkItemId?: number }[] = [];
  const searchMs = options.searchMs ?? 40_000;

  const openBatches = () =>
    [...batches.values()].filter((batch) => !batch.stoppedReason && items.some((item) => item.batchId === batch.id && item.status !== 'done'));
  const repository = {
    findOutageSince: vi.fn(() => {
      const known = openBatches().flatMap((batch) => batch.outageSince?.getTime() ?? []);
      return known.length > 0 ? new Date(Math.min(...known)) : null;
    }),
    markOutage: vi.fn((since: Date) => Promise.resolve(openBatches().forEach((batch) => (batch.outageSince = since)))),
    clearOutage: vi.fn(() => Promise.resolve(batches.forEach((batch) => (batch.outageSince = null)))),
    createBatch: vi.fn(
      (userId: number, action: 'ebook' | 'audiobook' | 'both' | 'complete', payloads: BulkRequestItemPayload[], outageSince: Date | null = null) => {
        const id = batches.size + 1;
        batches.set(id, { id, userId, action, stoppedReason: null, outageSince, createdAt: new Date(0) });
        payloads.forEach((payload, position) =>
          items.push({ id: items.length + 1, batchId: id, position, payload, status: 'queued', halves: [], completionId: null }),
        );
        return id;
      },
    ),
    findBatch: vi.fn((id: number) => {
      const batch = batches.get(id);
      return batch ? { batch, items: items.filter((item) => item.batchId === id) } : null;
    }),
    nextItem: vi.fn((aside: readonly number[] = []) => {
      const open = items.filter((item) => item.status !== 'done' && !aside.includes(item.id) && !batches.get(item.batchId)!.stoppedReason);
      const queued = [...open].sort((a, b) => a.position - b.position || a.batchId - b.batchId);
      const item = open.find((row) => row.status === 'running') ?? queued[0];
      return item ? { item, batch: batches.get(item.batchId)! } : null;
    }),
    markRunning: vi.fn((id: number) => {
      items.find((item) => item.id === id)!.status = 'running';
    }),
    recordHalves: vi.fn((id: number, halves: BulkRequestHalfResult[]) => {
      items.find((item) => item.id === id)!.halves = halves;
    }),
    finishItem: vi.fn((id: number, halves: BulkRequestHalfResult[], completionId: number | null) => {
      Object.assign(
        items.find((item) => item.id === id)!,
        { status: 'done', halves, completionId },
      );
    }),
    stopBatch: vi.fn((batchId: number, reason: string, halvesFor: (payload: BulkRequestItemPayload) => BulkRequestHalfResult[]) => {
      batches.get(batchId)!.stoppedReason = reason;
      for (const item of items.filter((row) => row.batchId === batchId && row.status === 'queued'))
        Object.assign(item, { status: 'done', halves: halvesFor(item.payload) });
    }),
    batchProgress: vi.fn((batchId: number) => ({
      open: items.filter((item) => item.batchId === batchId && item.status !== 'done').length,
      stoppedReason: batches.get(batchId)!.stoppedReason,
    })),
    findRequestStatuses: vi.fn((ids: number[]) => {
      return new Map(ids.map((id) => [id, searches.some((search) => search.requestId === id && search.end > clock) ? 'searching' : 'grabbed']));
    }),
    findItemRequests: vi.fn((itemId: number) =>
      searches
        .filter((search) => search.bulkItemId === itemId)
        .map((search) => ({ id: search.requestId, mediaKind: /audio(book)?$/.test(search.title) ? 'audiobook' : 'ebook' })),
    ),
  };

  const startSearch = (title: string, bulkItemId?: number) => {
    const requestId = nextRequestId++;
    const overlapping = searches.find((search) => search.start <= clock && search.end > clock);
    if (overlapping) throw new Error(`"${title}" searched while "${overlapping.title}" was still searching`);
    searches.push({ requestId, title, start: clock, end: clock + searchMs, bulkItemId });
    return requestId;
  };
  const requests = {
    checkAvailability: vi.fn((queries: { title: string; mediaKind: string }[]) =>
      queries.map((query) => options.availability?.(query.title, query.mediaKind) ?? none),
    ),
    submit: vi.fn((dto: { title: string; mediaKind: string; bulkItemId?: number }) => ({
      request: { id: startSearch(`${dto.title} ${dto.mediaKind}`, dto.bulkItemId), userId: 7 },
      subscribed: false,
    })),
    submitPair: vi.fn((dto: { title: string; bulkItemId?: number }) => {
      const ebook = startSearch(`${dto.title} pair`, dto.bulkItemId);
      searches.push({ requestId: ebook + 1000, title: `${dto.title} pair audio`, start: clock, end: clock + searchMs, bulkItemId: dto.bulkItemId });
      return {
        ebook: { request: { id: ebook, userId: 7 }, subscribed: false },
        audiobook: { request: { id: ebook + 1000, userId: 7 }, subscribed: false },
      };
    }),
  };
  const auth = { findActingUser: vi.fn(() => USER) };
  const completions = { start: vi.fn(() => 500) };
  const preferences = { getBookRequestPreferences: vi.fn(() => ({ defaultLanguage: 'en' })) };
  const sleeps: number[] = [];
  /** A server started on this same queue and clock, knowing only what the queue stored. */
  const start = () => {
    const service = new BookRequestBulkService(repository as never, requests as never, auth as never, completions as never, preferences as never);
    service.sleep = (ms: number) => {
      sleeps.push(ms);
      clock += ms;
      return Promise.resolve();
    };
    service.now = () => clock;
    return service;
  };
  const service = start();
  return { service, start, repository, requests, completions, preferences, auth, items, batches, searches, sleeps, clock: () => clock };
}

const book = (title: string, extra: Partial<BulkRequestItemPayload> = {}): BulkRequestItemPayload => ({ key: title, title, ...extra });

describe('BookRequestBulkService', () => {
  it('works a batch one book at a time, never starting a search while the last one is running', async () => {
    const { service, searches, items } = setup({ searchMs: 40_000 });
    service.kick = () => null;
    await service.enqueue({ action: 'ebook', items: [book('A'), book('B'), book('C')] }, USER);
    delete (service as { kick?: unknown }).kick;
    await service.kick();

    expect(items.map((item) => item.status)).toEqual(['done', 'done', 'done']);
    expect(searches.map((search) => search.title)).toEqual(['A ebook', 'B ebook', 'C ebook']);
    for (let i = 1; i < searches.length; i++) expect(searches[i]!.start).toBeGreaterThanOrEqual(searches[i - 1]!.end);
  });

  it('logs the end of each batch once, with how long it took, and each failed book with its duration', async () => {
    const lines: string[] = [];
    vi.spyOn(Logger.prototype, 'log').mockImplementation((line: unknown) => void lines.push(String(line)));
    vi.spyOn(Logger.prototype, 'warn').mockImplementation((line: unknown) => void lines.push(String(line)));
    const { service, requests, items } = setup({ searchMs: 1 });
    requests.checkAvailability.mockImplementation((queries: { title: string; mediaKind: string }[]) => {
      if (queries[0]!.title === 'A') throw new Error('provider down');
      return queries.map(() => none);
    });
    service.kick = () => null;
    await service.enqueue({ action: 'ebook', items: [book('A'), book('B')] }, USER);
    delete (service as { kick?: unknown }).kick;
    await service.kick();
    await vi.waitFor(() => expect(items.map((item) => item.status)).toEqual(['done', 'done']));

    const ends = lines.filter((line) => line.startsWith('[book_request.bulk] [end]'));
    expect(ends).toHaveLength(1);
    expect(ends[0]).toMatch(/batchId=1 userId=\d+ action=ebook durationMs=\d+ reason=done/);
    const fails = lines.filter((line) => line.startsWith('[book_request.bulk_item] [fail]'));
    expect(fails.length).toBeGreaterThan(0);
    for (const line of fails) expect(line).toMatch(/durationMs=\d+ errorClass=Error /);
    vi.restoreAllMocks();
  });

  it('still waits for a search when the batch progress cannot be read', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { service, repository, items, searches, sleeps } = setup({ searchMs: 40_000 });
    repository.batchProgress.mockRejectedValue(new Error('db down'));
    service.kick = () => null;
    await service.enqueue({ action: 'ebook', items: [book('A'), book('B')] }, USER);
    delete (service as { kick?: unknown }).kick;
    await service.kick();

    expect(items.map((item) => item.status)).toEqual(['done', 'done']);
    expect(searches[1]!.start).toBeGreaterThanOrEqual(searches[0]!.end);
    expect(sleeps).not.toContain(BULK_RETRY_MS);
    vi.restoreAllMocks();
  });

  it('keeps at least the minimum gap between books even when searches end at once', async () => {
    const { service, searches } = setup({ searchMs: 1 });
    service.kick = () => null;
    await service.enqueue({ action: 'audiobook', items: [book('A'), book('B')] }, USER);
    delete (service as { kick?: unknown }).kick;
    await service.kick();
    expect(searches[1]!.start - searches[0]!.start).toBe(BULK_MIN_GAP_MS);
  });

  it('moves on after the ceiling when a search never finishes', async () => {
    const { service, searches } = setup({ searchMs: 10 * BULK_MAX_WAIT_MS });
    service.submitItem = (_action, payload) => {
      searches.push({ requestId: searches.length + 1, title: payload.title, start: 0, end: Number.MAX_SAFE_INTEGER });
      return Promise.resolve({
        halves: [
          { mediaKind: 'ebook', outcome: 'requested', reason: null, requestId: searches.length, requestVisible: true, bookId: null, message: null },
        ],
        completionId: null,
        stop: false,
      });
    };
    const started: number[] = [];
    const original = service.submitItem.bind(service);
    service.submitItem = (...args) => {
      started.push(service.now());
      return original(...args);
    };
    service.kick = () => null;
    await service.enqueue({ action: 'ebook', items: [book('A'), book('B')] }, USER);
    delete (service as { kick?: unknown }).kick;
    await service.kick();
    expect(started[1]! - started[0]!).toBeGreaterThanOrEqual(BULK_MAX_WAIT_MS);
    expect(started[1]! - started[0]!).toBeLessThan(BULK_MAX_WAIT_MS + 10_000);
  });

  it('does not wait after a book that started no search', async () => {
    const { service, sleeps } = setup({ availability: () => ({ ...none, ownedBookId: 3 }) });
    service.kick = () => null;
    await service.enqueue({ action: 'ebook', items: [book('A'), book('B')] }, USER);
    delete (service as { kick?: unknown }).kick;
    await service.kick();
    expect(sleeps).toEqual([]);
  });

  it('resumes after a restart with the item it was working on, then the rest in order', async () => {
    const { service, items, searches } = setup({ searchMs: 1 });
    service.kick = () => null;
    await service.enqueue({ action: 'ebook', items: [book('A'), book('B'), book('C')] }, USER);
    items[0]!.status = 'done';
    items[2]!.status = 'running';
    delete (service as { kick?: unknown }).kick;
    await service.kick();
    expect(searches.map((search) => search.title)).toEqual(['C ebook', 'B ebook']);
  });

  it('tries a book again after an unexpected failure, and keeps what it then asks for', async () => {
    const { service, requests, items, sleeps } = setup({ searchMs: 1 });
    requests.checkAvailability.mockRejectedValueOnce(new Error('connection reset'));
    service.kick = () => null;
    await service.enqueue({ action: 'both', items: [book('A')] }, USER);
    delete (service as { kick?: unknown }).kick;
    await service.kick();
    await vi.waitFor(() => expect(items[0]!.status).toBe('done'));

    expect(sleeps).toContain(BULK_RETRY_MS);
    expect(items[0]!.halves.map((half) => half.outcome)).toEqual(['requested', 'requested']);
  });

  it('closes a book that keeps failing after its tries, in words that leak nothing, and goes on with the next', async () => {
    const { service, requests, items, searches } = setup({ searchMs: 1 });
    requests.checkAvailability.mockImplementation((queries: { title: string; mediaKind: string }[]) => {
      if (queries[0]!.title === 'A') throw new Error('secret connection string db://x');
      return queries.map(() => none);
    });
    service.kick = () => null;
    await service.enqueue({ action: 'both', items: [book('A'), book('B')] }, USER);
    delete (service as { kick?: unknown }).kick;
    await service.kick();
    await vi.waitFor(() => expect(items.map((item) => item.status)).toEqual(['done', 'done']));

    expect(requests.checkAvailability.mock.calls.filter(([queries]) => queries[0]!.title === 'A')).toHaveLength(BULK_ITEM_ATTEMPTS);
    expect(items[0]!.halves.map((half) => [half.outcome, half.message])).toEqual([
      ['failed', BULK_ITEM_FAILED_MESSAGE],
      ['failed', BULK_ITEM_FAILED_MESSAGE],
    ]);
    expect(searches.map((search) => search.title)).toEqual(['B pair', 'B pair audio']);
  });

  it('keeps a book through an outage of the database, however long, and asks for it once it is back', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const { service, repository, requests, items, sleeps } = setup({ searchMs: 1 });
      const outage = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' });
      for (let down = 0; down < BULK_ITEM_ATTEMPTS + 3; down++) requests.checkAvailability.mockRejectedValueOnce(outage);
      service.kick = () => null;
      await service.enqueue({ action: 'both', items: [book('A')] }, USER);
      delete (service as { kick?: unknown }).kick;
      await service.kick();
      await vi.waitFor(() => expect(items[0]!.status).toBe('done'));

      expect(sleeps.filter((ms) => ms === BULK_RETRY_MS)).toHaveLength(BULK_ITEM_ATTEMPTS + 3);
      expect(repository.finishItem).toHaveBeenCalledTimes(1);
      expect(items[0]!.halves.map((half) => half.outcome)).toEqual(['requested', 'requested']);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('keeps what it asked for when the database drops in the middle of asking, and asks for the rest once it is back', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const made: Record<string, number> = {};
      const { service, repository, requests, items } = setup({
        searchMs: 1,
        availability: (_title, kind) =>
          made[kind] ? { ...none, existingRequestId: made[kind], existingRequestStatus: 'searching', alreadySubscribed: true } : none,
      });
      const firstSubmit = requests.submit.getMockImplementation()!;
      const dropped = new Error('write failed', { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) });
      let drops = BULK_ITEM_ATTEMPTS + 1;
      requests.submit.mockImplementation((dto: { title: string; mediaKind: string }) => {
        if (dto.mediaKind === 'audiobook' && drops-- > 0) throw dropped;
        const result = firstSubmit(dto);
        made[dto.mediaKind] = result.request.id;
        return result;
      });
      service.kick = () => null;
      await service.enqueue({ action: 'both', items: [book('A', { targetBookId: 9 })] }, USER);
      delete (service as { kick?: unknown }).kick;
      await service.kick();
      await vi.waitFor(() => expect(items[0]!.status).toBe('done'));

      const ebookCalls = requests.submit.mock.calls.filter(([dto]) => (dto as { mediaKind: string }).mediaKind === 'ebook');
      expect(ebookCalls).toHaveLength(1);
      const stored = [...repository.recordHalves.mock.calls, ...repository.finishItem.mock.calls].flatMap(([, halves]) => halves);
      expect(stored.filter((half) => half.outcome === 'failed')).toEqual([]);
      expect(repository.finishItem).toHaveBeenCalledTimes(1);
      expect(items[0]!.halves.map((half) => [half.mediaKind, half.outcome, half.requestId])).toEqual([
        ['ebook', 'requested', made.ebook],
        ['audiobook', 'requested', made.audiobook],
      ]);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it.each([
    ['', false],
    [', also when what it had made could not be saved either', true],
  ])('counts as its own a request that was saved just before the database dropped, not as one already asked for%s', async (_when, saveDrops) => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const made: Record<string, number> = {};
      const { service, repository, requests, items } = setup({
        searchMs: 0,
        availability: (_title, kind) =>
          made[kind] ? { ...none, existingRequestId: made[kind], existingRequestStatus: 'searching', alreadySubscribed: true } : none,
      });
      const firstSubmit = requests.submit.getMockImplementation()!;
      const dropped = new Error('read failed', { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) });
      let drops = 1;
      requests.submit.mockImplementation((dto: { title: string; mediaKind: string }) => {
        const result = firstSubmit(dto);
        made[dto.mediaKind] = result.request.id;
        if (dto.mediaKind === 'audiobook' && drops-- > 0) {
          if (saveDrops)
            repository.recordHalves.mockImplementationOnce(() => {
              throw dropped;
            });
          throw dropped;
        }
        return result;
      });
      service.kick = () => null;
      await service.enqueue({ action: 'both', items: [book('A', { targetBookId: 9 })] }, USER);
      delete (service as { kick?: unknown }).kick;
      await service.kick();
      await vi.waitFor(() => expect(items[0]!.status).toBe('done'));

      expect(items[0]!.halves.map((half) => [half.mediaKind, half.outcome, half.reason, half.requestId])).toEqual([
        ['ebook', 'requested', null, made.ebook],
        ['audiobook', 'requested', null, made.audiobook],
      ]);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('closes a book whose asking keeps failing in words that leak nothing, keeping the request it did make', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const made: Record<string, number> = {};
      const { service, repository, requests, items } = setup({
        searchMs: 1,
        availability: (_title, kind) =>
          made[kind] ? { ...none, existingRequestId: made[kind], existingRequestStatus: 'searching', alreadySubscribed: true } : none,
      });
      const firstSubmit = requests.submit.getMockImplementation()!;
      requests.submit.mockImplementation((dto: { title: string; mediaKind: string }) => {
        if (dto.mediaKind === 'audiobook') throw new Error('Failed query: insert into book_requests params: secret title');
        const result = firstSubmit(dto);
        made[dto.mediaKind] = result.request.id;
        return result;
      });
      service.kick = () => null;
      await service.enqueue({ action: 'both', items: [book('A', { targetBookId: 9 })] }, USER);
      delete (service as { kick?: unknown }).kick;
      await service.kick();
      await vi.waitFor(() => expect(items[0]!.status).toBe('done'));

      expect(requests.submit.mock.calls.filter(([dto]) => (dto as { mediaKind: string }).mediaKind === 'audiobook')).toHaveLength(BULK_ITEM_ATTEMPTS);
      const stored = [...repository.recordHalves.mock.calls, ...repository.finishItem.mock.calls].flatMap(([, halves]) => halves);
      expect(stored.some((half) => half.message?.includes('secret'))).toBe(false);
      expect(items[0]!.halves.map((half) => [half.mediaKind, half.outcome, half.message])).toEqual([
        ['ebook', 'requested', null],
        ['audiobook', 'failed', BULK_ITEM_FAILED_MESSAGE],
      ]);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it.each([
    ['from a book page', { targetBookId: 9 }],
    ['when the pair fails too', {}],
  ])('still asks for the audiobook when the ebook keeps failing, %s, and asks for it once', async (_when, extra) => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const made: Record<string, number> = {};
      const { service, requests, items } = setup({
        searchMs: 1,
        availability: (_title, kind) =>
          made[kind] ? { ...none, existingRequestId: made[kind], existingRequestStatus: 'searching', alreadySubscribed: true } : none,
      });
      const firstSubmit = requests.submit.getMockImplementation()!;
      requests.submitPair.mockRejectedValue(new Error('boom'));
      requests.submit.mockImplementation((dto: { title: string; mediaKind: string }) => {
        if (dto.mediaKind === 'ebook') throw new Error('boom');
        const result = firstSubmit(dto);
        made[dto.mediaKind] = result.request.id;
        return result;
      });
      service.kick = () => null;
      await service.enqueue({ action: 'both', items: [book('A', extra)] }, USER);
      delete (service as { kick?: unknown }).kick;
      await service.kick();
      await vi.waitFor(() => expect(items[0]!.status).toBe('done'));

      expect(requests.submit.mock.calls.filter(([dto]) => (dto as { mediaKind: string }).mediaKind === 'audiobook')).toHaveLength(1);
      expect(items[0]!.halves.map((half) => [half.mediaKind, half.outcome, half.requestId, half.message])).toEqual([
        ['ebook', 'failed', null, BULK_ITEM_FAILED_MESSAGE],
        ['audiobook', 'requested', made.audiobook, null],
      ]);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('counts both requests of a pair as its own when the pair failed after saving them and the database then dropped', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const made: Record<string, number> = {};
      const { service, requests, items } = setup({
        searchMs: 1,
        availability: (_title, kind) =>
          made[kind] ? { ...none, existingRequestId: made[kind], existingRequestStatus: 'searching', alreadySubscribed: true } : none,
      });
      const pair = requests.submitPair.getMockImplementation()!;
      requests.submitPair.mockImplementationOnce((dto: { title: string }) => {
        const saved = pair(dto);
        made.ebook = saved.ebook.request.id;
        made.audiobook = saved.audiobook.request.id;
        throw new Error('canceling statement due to statement timeout');
      });
      requests.submit.mockImplementationOnce(() => {
        throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
      });
      service.kick = () => null;
      await service.enqueue({ action: 'both', items: [book('A')] }, USER);
      delete (service as { kick?: unknown }).kick;
      await service.kick();
      await vi.waitFor(() => expect(items[0]!.status).toBe('done'));

      expect(items[0]!.halves.map((half) => [half.mediaKind, half.outcome, half.requestId])).toEqual([
        ['ebook', 'requested', made.ebook],
        ['audiobook', 'requested', made.audiobook],
      ]);
      expect(requests.submitPair).toHaveBeenCalledTimes(1);
      expect(requests.submit).toHaveBeenCalledTimes(1);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("never counts somebody else's request as its own after a try that got no answer", async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      let theirs: number | null = null;
      const { service, requests, items } = setup({
        searchMs: 1,
        availability: () => (theirs ? { ...none, existingRequestId: theirs, existingRequestStatus: 'searching', alreadySubscribed: true } : none),
      });
      requests.submit.mockImplementationOnce(() => {
        theirs = 900;
        throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
      });
      service.kick = () => null;
      await service.enqueue({ action: 'audiobook', items: [book('A')] }, USER);
      delete (service as { kick?: unknown }).kick;
      await service.kick();
      await vi.waitFor(() => expect(items[0]!.status).toBe('done'));

      expect(requests.submit).toHaveBeenCalledTimes(1);
      expect(items[0]!.halves.map((half) => [half.outcome, half.reason, half.requestId])).toEqual([['skipped', 'requested', 900]]);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('waits out the database dropping while the pair is asked for, without counting it as a try', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const { service, requests, items } = setup({ searchMs: 1 });
      const dropped = Object.assign(new Error('Connection terminated unexpectedly'), { code: 'ECONNRESET' });
      for (let down = 0; down < BULK_ITEM_ATTEMPTS + 1; down++) requests.submitPair.mockRejectedValueOnce(dropped);
      service.kick = () => null;
      await service.enqueue({ action: 'both', items: [book('A')] }, USER);
      delete (service as { kick?: unknown }).kick;
      await service.kick();
      await vi.waitFor(() => expect(items[0]!.status).toBe('done'));

      expect(requests.submit).not.toHaveBeenCalled();
      expect(requests.submitPair).toHaveBeenCalledTimes(BULK_ITEM_ATTEMPTS + 2);
      expect(items[0]!.halves.map((half) => half.outcome)).toEqual(['requested', 'requested']);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('stops waiting for one book once the database has been out of reach past the limit, and goes on with the next', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const errors = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      const { service, requests, items, clock } = setup({ searchMs: 1 });
      const outage = Object.assign(new DatabaseError('the database system is starting up', 0, 'error'), { code: '57P03' });
      requests.checkAvailability.mockImplementation((queries: { title: string; mediaKind: string }[]) => {
        if (queries[0]!.title === 'A') throw outage;
        return queries.map(() => none);
      });
      service.kick = () => null;
      await service.enqueue({ action: 'both', items: [book('A'), book('B')] }, USER);
      delete (service as { kick?: unknown }).kick;
      await service.kick();
      await vi.waitFor(() => expect(items.map((item) => item.status)).toEqual(['done', 'done']), { timeout: 10_000 });

      expect(clock()).toBeGreaterThanOrEqual(BULK_OUTAGE_LIMIT_MS);
      expect(items[0]!.halves.map((half) => [half.outcome, half.message])).toEqual([
        ['failed', BULK_ITEM_FAILED_MESSAGE],
        ['failed', BULK_ITEM_FAILED_MESSAGE],
      ]);
      expect(items[1]!.halves.map((half) => half.outcome)).toEqual(['requested', 'requested']);
      expect(errors.mock.calls.length).toBeGreaterThan(0);
      const waited = errors.mock.calls.map(([line]) => Number(/waitedMs=(\d+)/.exec(String(line))?.[1]));
      expect(waited.every((ms) => ms >= BULK_OUTAGE_ALERT_MS)).toBe(true);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('waits out one outage once for the whole queue, not once for each book', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      const { service, requests, items, clock } = setup({ searchMs: 1 });
      requests.checkAvailability.mockImplementation(() => {
        throw Object.assign(new DatabaseError('the database system is starting up', 0, 'error'), { code: '57P03' });
      });
      service.kick = () => null;
      await service.enqueue({ action: 'both', items: [book('A'), book('B')] }, USER);
      delete (service as { kick?: unknown }).kick;
      await service.kick();
      await vi.waitFor(() => expect(items.map((item) => item.status)).toEqual(['done', 'done']), { timeout: 10_000 });

      expect(clock()).toBeGreaterThanOrEqual(BULK_OUTAGE_LIMIT_MS);
      expect(clock()).toBeLessThan(BULK_OUTAGE_LIMIT_MS + 2 * BULK_ITEM_ATTEMPTS * BULK_RETRY_MS);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('starts the outage limit again once a book got an answer, so a second outage is waited out in full', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      const { service, requests, items, clock } = setup({ searchMs: 1 });
      const outageMs = BULK_OUTAGE_LIMIT_MS * 0.75;
      const downSince = new Map<string, number>();
      requests.checkAvailability.mockImplementation((queries: { title: string; mediaKind: string }[]) => {
        const { title } = queries[0]!;
        if (!downSince.has(title)) downSince.set(title, clock());
        if (clock() - downSince.get(title)! < outageMs)
          throw Object.assign(new DatabaseError('the database system is starting up', 0, 'error'), { code: '57P03' });
        return queries.map(() => none);
      });
      service.kick = () => null;
      await service.enqueue({ action: 'both', items: [book('A'), book('B')] }, USER);
      delete (service as { kick?: unknown }).kick;
      await service.kick();
      await vi.waitFor(() => expect(items.map((item) => item.status)).toEqual(['done', 'done']), { timeout: 10_000 });

      expect(clock()).toBeGreaterThan(BULK_OUTAGE_LIMIT_MS);
      expect(items.flatMap((item) => item.halves.map((half) => half.outcome))).toEqual(['requested', 'requested', 'requested', 'requested']);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("holds another user's books for one outage limit, not for one more per book ahead of theirs", async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      const { service, requests, items, batches, searches } = setup({ searchMs: 1 });
      requests.checkAvailability.mockImplementation((queries: { title: string; mediaKind: string }[]) => {
        if (queries[0]!.title !== 'Theirs')
          throw Object.assign(new DatabaseError('the database system is starting up', 0, 'error'), { code: '57P03' });
        return queries.map(() => none);
      });
      service.kick = () => null;
      await service.enqueue({ action: 'ebook', items: [book('Mine 1')] }, USER);
      await service.enqueue({ action: 'ebook', items: [book('Mine 2')] }, USER);
      await service.enqueue({ action: 'ebook', items: [book('Theirs')] }, { id: 8 } as never);
      delete (service as { kick?: unknown }).kick;
      await service.kick();
      await vi.waitFor(() => expect(items.every((item) => item.status === 'done')).toBe(true), { timeout: 10_000 });

      expect([...batches.values()].map((batch) => batch.userId)).toEqual([7, 7, 8]);
      expect(items.map((item) => item.halves[0]!.outcome)).toEqual(['failed', 'failed', 'requested']);
      expect(searches[0]!.start).toBeLessThan(BULK_OUTAGE_LIMIT_MS + 2 * BULK_ITEM_ATTEMPTS * BULK_RETRY_MS);
    } finally {
      vi.restoreAllMocks();
    }
  });

  describe('a restart during an outage', () => {
    const down = () => {
      throw Object.assign(new DatabaseError('the database system is starting up', 0, 'error'), { code: '57P03' });
    };
    /** Runs the queue until it has slept `ms` on its clock, then ends that server. */
    const runFor = async (run: ReturnType<typeof setup>, service: BookRequestBulkService, ms: number) => {
      const until = run.clock() + ms;
      const sleep = service.sleep;
      service.sleep = async (wait) => {
        await sleep(wait);
        if (run.clock() >= until) service.onModuleDestroy();
      };
      await service.kick();
      await vi.waitFor(() => expect(run.clock()).toBeGreaterThanOrEqual(until), { timeout: 10_000 });
      await wait(5);
    };
    const queue = async (service: BookRequestBulkService, titles: string[], user = USER) => {
      service.kick = () => null;
      await service.enqueue({ action: 'ebook', items: titles.map((title) => book(title)) }, user);
      delete (service as { kick?: unknown }).kick;
    };
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    beforeEach(() => {
      vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    });
    afterEach(() => vi.restoreAllMocks());

    it('goes on with the limit it had, never a new one', async () => {
      const run = setup({ searchMs: 1 });
      run.requests.checkAvailability.mockImplementation(down);
      await queue(run.service, ['A']);
      await runFor(run, run.service, BULK_OUTAGE_LIMIT_MS * 0.75);
      expect(run.items[0]!.status).toBe('running');

      await run.start().kick();
      await vi.waitFor(() => expect(run.items[0]!.status).toBe('done'), { timeout: 10_000 });

      expect(run.clock()).toBeGreaterThanOrEqual(BULK_OUTAGE_LIMIT_MS);
      expect(run.clock()).toBeLessThan(BULK_OUTAGE_LIMIT_MS + 2 * BULK_ITEM_ATTEMPTS * BULK_RETRY_MS);
    });

    it('gives a batch made during the outage the running clock, also once the batch before it is closed', async () => {
      const run = setup({ searchMs: 1 });
      run.requests.checkAvailability.mockImplementation(down);
      await queue(run.service, ['A']);
      await runFor(run, run.service, BULK_OUTAGE_LIMIT_MS * 0.75);
      await queue(run.service, ['B'], { id: 8 } as never);
      expect(run.batches.get(2)!.outageSince).toEqual(run.batches.get(1)!.outageSince);
      expect(run.batches.get(2)!.outageSince).not.toBeNull();
      run.batches.get(1)!.stoppedReason = 'selfServeLimit';

      await run.start().kick();
      await vi.waitFor(() => expect(run.items[1]!.status).toBe('done'), { timeout: 10_000 });

      expect(run.clock()).toBeLessThan(BULK_OUTAGE_LIMIT_MS + 2 * BULK_ITEM_ATTEMPTS * BULK_RETRY_MS);
    });

    it('starts clean when no batch is open, whatever a closed one still holds', async () => {
      const run = setup({ searchMs: 1 });
      await queue(run.service, ['Old']);
      Object.assign(run.batches.get(1)!, { stoppedReason: 'selfServeLimit', outageSince: new Date(-10 * BULK_OUTAGE_LIMIT_MS) });
      const restarted = run.start();
      await restarted.kick();

      run.requests.checkAvailability.mockImplementation(down);
      await queue(restarted, ['A']);
      await restarted.kick();
      await vi.waitFor(() => expect(run.items[1]!.status).toBe('done'), { timeout: 10_000 });

      expect(run.clock()).toBeGreaterThanOrEqual(BULK_OUTAGE_LIMIT_MS);
    });

    it('forgets the outage once a book got an answer', async () => {
      const run = setup({ searchMs: 1 });
      let tries = 0;
      run.requests.checkAvailability.mockImplementation((queries: { title: string; mediaKind: string }[]) =>
        tries++ < 5 ? down() : queries.map(() => none),
      );
      await queue(run.service, ['A', 'B']);
      await run.service.kick();
      await vi.waitFor(() => expect(run.items.every((item) => item.status === 'done')).toBe(true));

      expect(run.repository.markOutage).toHaveBeenCalledTimes(5);
      expect([...run.batches.values()].map((batch) => batch.outageSince)).toEqual([null]);
    });

    it('keeps the queue going when the clock itself cannot be saved', async () => {
      const run = setup({ searchMs: 1 });
      run.repository.markOutage.mockRejectedValue(new Error('down'));
      run.repository.clearOutage.mockRejectedValue(new Error('down'));
      run.requests.checkAvailability.mockImplementationOnce(down);
      await queue(run.service, ['A', 'B']);
      await run.service.kick();
      await vi.waitFor(() => expect(run.items.every((item) => item.status === 'done')).toBe(true));

      expect(run.items.map((item) => item.halves[0]!.outcome)).toEqual(['requested', 'requested']);
    });
  });

  it('goes on with the next book when reading the batch progress hangs', async () => {
    vi.useFakeTimers();
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const { service, repository, items } = setup({ searchMs: 1 });
      repository.batchProgress.mockReturnValue(new Promise(() => {}));
      service.kick = () => null;
      await service.enqueue({ action: 'ebook', items: [book('A'), book('B')] }, USER);
      delete (service as { kick?: unknown }).kick;
      const run = service.kick();

      await vi.advanceTimersByTimeAsync(BULK_PROGRESS_DEADLINE_MS * 3);
      await run;

      expect(items.map((item) => item.status)).toEqual(['done', 'done']);
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it('closes a book the request service refuses at once, with that refusal', async () => {
    const { service, requests, items } = setup({ searchMs: 1 });
    requests.checkAvailability.mockRejectedValueOnce(new BadRequestException('Title is too long'));
    service.kick = () => null;
    await service.enqueue({ action: 'ebook', items: [book('A')] }, USER);
    delete (service as { kick?: unknown }).kick;
    await service.kick();
    expect(items[0]!.halves).toEqual([expect.objectContaining({ outcome: 'failed', message: 'Title is too long' })]);
    expect(requests.checkAvailability).toHaveBeenCalledTimes(1);
  });

  it('keeps the requests it made when following the complete book keeps failing, never asking twice', async () => {
    const made: Record<string, number> = {};
    const { service, completions, requests, items } = setup({
      searchMs: 1,
      availability: (_title, kind) =>
        made[kind] ? { ...none, existingRequestId: made[kind], existingRequestStatus: 'searching', alreadySubscribed: true } : none,
    });
    const firstPair = requests.submitPair.getMockImplementation()!;
    requests.submitPair.mockImplementation((dto: { title: string }) => {
      const pair = firstPair(dto);
      made.ebook = pair.ebook.request.id;
      made.audiobook = pair.audiobook.request.id;
      return pair;
    });
    completions.start.mockRejectedValue(new Error('database is gone'));
    service.kick = () => null;
    await service.enqueue({ action: 'complete', items: [book('A')] }, READ_ALONG_USER);
    delete (service as { kick?: unknown }).kick;
    await service.kick();
    await vi.waitFor(() => expect(items[0]!.status).toBe('done'));

    expect(requests.submitPair).toHaveBeenCalledTimes(1);
    expect(completions.start).toHaveBeenCalledTimes(BULK_ITEM_ATTEMPTS);
    expect(items[0]!.halves.map((half) => [half.outcome, half.requestId])).toEqual([
      ['requested', made.ebook],
      ['requested', made.audiobook],
    ]);
    expect(items[0]!.completionId).toBeNull();
  });

  it('after a restart, still counts the requests it had made as its own, and waits for their search', async () => {
    const { service, items, sleeps, requests } = setup({
      searchMs: 1,
      availability: (_title, kind) => ({
        ...none,
        existingRequestId: kind === 'ebook' ? 500 : 501,
        existingRequestStatus: 'searching',
        alreadySubscribed: true,
      }),
    });
    service.kick = () => null;
    await service.enqueue({ action: 'both', items: [book('A')] }, USER);
    Object.assign(items[0]!, {
      status: 'running',
      halves: [
        { mediaKind: 'ebook', outcome: 'requested', reason: null, requestId: 500, requestVisible: true, bookId: null, message: null },
        { mediaKind: 'audiobook', outcome: 'requested', reason: null, requestId: 501, requestVisible: true, bookId: null, message: null },
      ],
    });
    delete (service as { kick?: unknown }).kick;
    await service.kick();

    expect(requests.submitPair).not.toHaveBeenCalled();
    expect(items[0]!.halves.map((half) => [half.outcome, half.requestId])).toEqual([
      ['requested', 500],
      ['requested', 501],
    ]);
    expect(sleeps).toContain(BULK_MIN_GAP_MS);
  });

  it('keeps the requests a restarted item had made when its requester can no longer sign in, and waits for their search', async () => {
    const { service, items, sleeps, auth, searches, clock } = setup({ searchMs: 1 });
    service.kick = () => null;
    await service.enqueue({ action: 'both', items: [book('A')] }, USER);
    Object.assign(items[0]!, {
      status: 'running',
      halves: [{ mediaKind: 'ebook', outcome: 'requested', reason: null, requestId: 500, requestVisible: true, bookId: null, message: null }],
    });
    searches.push({ requestId: 500, title: 'A ebook', start: clock(), end: clock() + 40_000 });
    auth.findActingUser.mockReturnValue(null as never);
    delete (service as { kick?: unknown }).kick;
    await service.kick();

    expect(items[0]!.status).toBe('done');
    expect(items[0]!.halves.map((half) => [half.mediaKind, half.outcome, half.requestId])).toEqual([
      ['ebook', 'requested', 500],
      ['audiobook', 'failed', null],
    ]);
    expect(items[0]!.halves[1]!.message).toBe('The requester can no longer sign in');
    expect(sleeps.reduce((total, ms) => total + ms, 0)).toBeGreaterThanOrEqual(40_000);
  });

  it('keeps the skips a restarted item had recorded when its requester can no longer sign in', async () => {
    const { service, items, auth } = setup({ searchMs: 1 });
    service.kick = () => null;
    await service.enqueue({ action: 'both', items: [book('A')] }, USER);
    const owned = { mediaKind: 'ebook', outcome: 'skipped', reason: 'owned', requestId: null, requestVisible: false, bookId: 9, message: null };
    Object.assign(items[0]!, { status: 'running', halves: [owned] });
    auth.findActingUser.mockReturnValue(null as never);
    delete (service as { kick?: unknown }).kick;
    await service.kick();

    expect(items[0]!.halves.map((half) => [half.mediaKind, half.outcome, half.bookId])).toEqual([
      ['ebook', 'skipped', 9],
      ['audiobook', 'failed', null],
    ]);
  });

  it.each([
    ['one format', 'ebook'],
    ['the pair', 'both'],
  ] as const)('never keeps an ended request as made when the database drops while asking for %s again', async (_what, action) => {
    const { service, repository, requests } = setup();
    repository.findRequestStatuses.mockReturnValue(new Map([[41, 'cancelled']]));
    const dropped = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
    requests.submit.mockRejectedValue(dropped);
    requests.submitPair.mockRejectedValue(dropped);
    const earlier: BulkRequestHalfResult[] = [
      { mediaKind: 'ebook', outcome: 'requested', reason: null, requestId: 41, requestVisible: true, bookId: null, message: null },
    ];

    await expect(service.submitItem(action, book('A'), USER, earlier)).rejects.toMatchObject({ halves: [], cause: dropped });
  });

  it.each(['cancelled', 'deleted'])(
    'follows the book on the shelf, not an own request that was %s, when a retry finds the format owned',
    async (gone) => {
      const { service, completions, requests, repository, items } = setup({ searchMs: 1 });
      completions.start.mockRejectedValueOnce(new Error('database is gone'));
      let firstEbook = 0;
      requests.checkAvailability.mockImplementation((queries: { title: string; mediaKind: string }[]) =>
        queries.map((query) =>
          completions.start.mock.calls.length === 0
            ? none
            : query.mediaKind === 'ebook'
              ? { ...none, ownedBookId: 9 }
              : { ...none, existingRequestId: firstEbook + 1000, existingRequestStatus: 'searching', alreadySubscribed: true },
        ),
      );
      const statuses = repository.findRequestStatuses.getMockImplementation()!;
      repository.findRequestStatuses.mockImplementation((ids: number[]) => {
        const found = statuses(ids);
        if (completions.start.mock.calls.length > 0 && found.has(firstEbook)) {
          if (gone === 'deleted') found.delete(firstEbook);
          else found.set(firstEbook, gone);
        }
        return found;
      });
      requests.submitPair.mockImplementationOnce((dto: { title: string }) => {
        const pair = requests.submitPair.getMockImplementation()!(dto);
        firstEbook = pair.ebook.request.id;
        return pair;
      });
      service.kick = () => null;
      await service.enqueue({ action: 'complete', items: [book('A')] }, READ_ALONG_USER);
      delete (service as { kick?: unknown }).kick;
      await service.kick();
      await vi.waitFor(() => expect(items[0]!.status).toBe('done'));

      expect(completions.start).toHaveBeenLastCalledWith(
        expect.objectContaining({ ebook: { requestId: null, bookId: 9 }, audiobook: { requestId: firstEbook + 1000, bookId: null } }),
      );
      expect(items[0]!.halves.find((half) => half.mediaKind === 'ebook')).toMatchObject({ reason: 'owned', bookId: 9, requestId: null });
    },
  );

  it('reads which earlier requests ended before asking for anything, so a failed read never loses a new request', async () => {
    const { service, repository, requests } = setup({ searchMs: 1 });
    repository.findRequestStatuses.mockRejectedValueOnce(new Error('connection reset'));
    const earlier = [
      { mediaKind: 'ebook', outcome: 'requested', reason: null, requestId: 41, requestVisible: true, bookId: null, message: null },
    ] as const;

    await expect(service.submitItem('both', book('A'), USER, [...earlier])).rejects.toThrow('connection reset');
    expect(requests.submit).not.toHaveBeenCalled();
    expect(requests.submitPair).not.toHaveBeenCalled();
  });

  it('keeps the requests an earlier try made when a later try fails before asking', async () => {
    const { service, completions, requests, items } = setup({ searchMs: 1 });
    completions.start.mockRejectedValueOnce(new Error('database is gone'));
    requests.checkAvailability.mockImplementation((queries: { title: string; mediaKind: string }[]) => {
      if (completions.start.mock.calls.length > 0) throw new Error('connection reset');
      return queries.map(() => none);
    });
    service.kick = () => null;
    await service.enqueue({ action: 'complete', items: [book('A')] }, READ_ALONG_USER);
    delete (service as { kick?: unknown }).kick;
    await service.kick();
    await vi.waitFor(() => expect(items[0]!.status).toBe('done'));

    expect(requests.submitPair).toHaveBeenCalledTimes(1);
    expect(items[0]!.halves.map((half) => [half.outcome, half.requestId !== null])).toEqual([
      ['requested', true],
      ['requested', true],
    ]);
  });

  it.each([
    ['fails', new Error('preferences unavailable')],
    ['is refused', new BadRequestException('Not now')],
  ])('keeps a request sent without an answer when the last try %s before looking for it', async (_how, error) => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      let own: number | null = null;
      const { service, requests, preferences, items, searches, sleeps } = setup({
        searchMs: 1,
        availability: () => (own ? { ...none, existingRequestId: own, existingRequestStatus: 'searching', alreadySubscribed: true } : none),
      });
      requests.submit.mockImplementationOnce((dto) => {
        own = 900;
        searches.push({ requestId: own, title: 'A ebook', start: 0, end: 1, bulkItemId: dto.bulkItemId });
        preferences.getBookRequestPreferences.mockImplementation(() => {
          throw error;
        });
        throw new Error('no answer');
      });
      service.kick = () => null;
      await service.enqueue({ action: 'ebook', items: [book('A')] }, USER);
      delete (service as { kick?: unknown }).kick;
      await service.kick();
      await vi.waitFor(() => expect(items[0]!.status).toBe('done'));
      await service.kick();

      expect(requests.submit).toHaveBeenCalledTimes(1);
      expect(items[0]!.halves.map((half) => [half.outcome, half.requestId])).toEqual([['requested', 900]]);
      expect(sleeps).toContain(BULK_MIN_GAP_MS);
    } finally {
      vi.restoreAllMocks();
    }
  });

  describe('a book whose request got no answer', () => {
    beforeEach(() => {
      vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    /** Request 900 is on the shelf's request list from the moment `ask` runs: made by the batch, or by hand by the same user. */
    function unanswered(by: 'batch' | 'hand') {
      let asked = false;
      const queue = setup({
        searchMs: 40_000,
        availability: (title) =>
          asked && title === 'A' ? { ...none, existingRequestId: 900, existingRequestStatus: 'searching', alreadySubscribed: true } : none,
      });
      const ask = (bulkItemId?: number) => {
        asked = true;
        const start = queue.clock();
        queue.searches.push({ requestId: 900, title: 'A ebook', start, end: start + 40_000, ...(by === 'batch' ? { bulkItemId } : {}) });
      };
      return { ...queue, ask };
    }
    const dropped = () => Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
    const outcome = (item: FakeItem) => item.halves.map((half) => [half.outcome, half.reason, half.requestId]);

    it('is recovered as requested after a restart, never asked for twice, and its search is waited for', async () => {
      const { service, start, requests, items, searches, ask } = unanswered('batch');
      requests.submit.mockImplementationOnce((dto) => {
        ask(dto.bulkItemId);
        service.onModuleDestroy();
        throw dropped();
      });
      service.kick = () => null;
      await service.enqueue({ action: 'ebook', items: [book('A'), book('B')] }, USER);
      delete (service as { kick?: unknown }).kick;
      await service.kick();
      expect(items[0]!.status).toBe('running');
      await start().kick();

      expect(requests.submit.mock.calls.map(([dto]) => dto.title)).toEqual(['A', 'B']);
      expect(outcome(items[0]!)).toEqual([['requested', null, 900]]);
      expect(searches[1]!.start).toBeGreaterThanOrEqual(searches[0]!.end);
    });

    it('is asked for once when the server stopped before sending', async () => {
      const { service, start, requests, preferences, items } = setup({ searchMs: 1 });
      preferences.getBookRequestPreferences.mockImplementationOnce(() => {
        service.onModuleDestroy();
        throw dropped();
      });
      service.kick = () => null;
      await service.enqueue({ action: 'ebook', items: [book('A')] }, USER);
      delete (service as { kick?: unknown }).kick;
      await service.kick();
      expect(requests.submit).not.toHaveBeenCalled();
      await start().kick();

      expect(requests.submit).toHaveBeenCalledTimes(1);
      expect(items[0]!.halves[0]!.outcome).toBe('requested');
    });

    it.each(['restarts', 'keeps running'])(
      'stays already requested when the send never arrived, the user then asked by hand, and the server %s',
      async (server) => {
        const { service, start, requests, items, ask } = unanswered('hand');
        requests.submit.mockImplementationOnce(() => {
          ask();
          if (server === 'restarts') service.onModuleDestroy();
          throw dropped();
        });
        service.kick = () => null;
        await service.enqueue({ action: 'ebook', items: [book('A')] }, USER);
        delete (service as { kick?: unknown }).kick;
        await service.kick();
        if (server === 'restarts') await start().kick();
        await vi.waitFor(() => expect(items[0]!.status).toBe('done'));

        expect(requests.submit).toHaveBeenCalledTimes(1);
        expect(outcome(items[0]!)).toEqual([['skipped', 'requested', 900]]);
      },
    );

    it('is looked up again, after a rest each time, while the database is away, and never closed as failed', async () => {
      const { service, repository, requests, preferences, items, sleeps, ask } = unanswered('batch');
      const lookup = repository.findItemRequests.getMockImplementation()!;
      let failures = 0;
      repository.findItemRequests.mockImplementation((itemId) => {
        if (requests.submit.mock.calls.length > 0 && failures < 8) {
          failures++;
          throw dropped();
        }
        return lookup(itemId);
      });
      requests.submit.mockImplementationOnce((dto) => {
        ask(dto.bulkItemId);
        preferences.getBookRequestPreferences.mockImplementation(() => {
          throw new Error('preferences unavailable');
        });
        throw new Error('no answer');
      });
      service.kick = () => null;
      await service.enqueue({ action: 'ebook', items: [book('A')] }, USER);
      delete (service as { kick?: unknown }).kick;
      await service.kick();
      await vi.waitFor(() => expect(items[0]!.status).toBe('done'));

      expect(requests.submit).toHaveBeenCalledTimes(1);
      expect(repository.finishItem).toHaveBeenCalledTimes(1);
      expect(outcome(items[0]!)).toEqual([['requested', null, 900]]);
      expect(failures).toBe(8);
      expect(sleeps.filter((ms) => ms === BULK_RETRY_MS).length).toBeGreaterThanOrEqual(5);
    });
  });

  describe('one book that cannot be worked', () => {
    beforeEach(() => {
      vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    /** Fails for the first book only, and ends the run should the queue never get past it. */
    function failingFor(service: BookRequestBulkService, itemId: number, tries = 40) {
      let failures = 0;
      return (id: number) => {
        if (id !== itemId) return;
        if (++failures > tries) service.onModuleDestroy();
        throw new Error('invalid row');
      };
    }

    async function twoUsers(queue: ReturnType<typeof setup>) {
      const { service } = queue;
      service.kick = () => null;
      await service.enqueue({ action: 'ebook', items: [book('A')] }, USER);
      await service.enqueue({ action: 'ebook', items: [book('B')] }, { id: 8 } as never);
      delete (service as { kick?: unknown }).kick;
    }

    it("steps aside when its own requests cannot be read, saying so without calling it failed, and another user's book goes on", async () => {
      const queue = setup({ searchMs: 1 });
      const { service, repository, requests, items } = queue;
      const fail = failingFor(service, 1);
      const lookup = repository.findItemRequests.getMockImplementation()!;
      repository.findItemRequests.mockImplementation((id) => {
        fail(id);
        return lookup(id);
      });
      await twoUsers(queue);
      await service.kick();
      await vi.waitFor(() => expect(items[1]!.status).toBe('done'));

      expect(items[1]!.halves[0]!.outcome).toBe('requested');
      expect(requests.submit.mock.calls.map(([dto]) => dto.title)).toEqual(['B']);
      expect(items[0]!.status).toBe('done');
      expect(items[0]!.halves).toEqual([expect.objectContaining({ outcome: 'skipped', reason: 'unconfirmed', message: null })]);
      expect(repository.findItemRequests.mock.calls.filter(([id]) => id === 1)).toHaveLength(BULK_ITEM_ATTEMPTS + 1);
    });

    it.each(['markRunning', 'finishItem'] as const)("lets another user's book go first when its row cannot be written (%s)", async (write) => {
      const queue = setup({ searchMs: 1 });
      const { service, repository, requests, items, searches, sleeps } = queue;
      requests.checkAvailability.mockImplementation((queries) =>
        queries.map((query) => {
          const made = searches.find((search) => search.title === `${query.title} ${query.mediaKind}`);
          return made ? { ...none, existingRequestId: made.requestId, existingRequestStatus: 'searching', alreadySubscribed: true } : none;
        }),
      );
      const fail = failingFor(service, 1, 12);
      for (const name of write === 'markRunning' ? (['markRunning', 'finishItem'] as const) : (['finishItem'] as const)) {
        const original = repository[name].getMockImplementation() as (...args: unknown[]) => void;
        repository[name].mockImplementation((...args: unknown[]) => {
          fail(args[0] as number);
          return original(...args);
        });
      }
      await twoUsers(queue);
      await service.kick();
      await vi.waitFor(() => expect(repository.nextItem.mock.calls.length).toBeGreaterThan(5));
      await vi.waitFor(() => expect(items[1]!.status).toBe('done'));

      expect(items[1]!.halves[0]!.outcome).toBe('requested');
      expect(items[0]!.status).not.toBe('done');
      expect(requests.submit.mock.calls.filter(([dto]) => dto.title === 'A').length).toBeLessThanOrEqual(1);
      expect(sleeps.filter((ms) => ms === BULK_RETRY_MS).length).toBeGreaterThanOrEqual(BULK_ITEM_ATTEMPTS);
    });

    it.each(['finding the requester', 'reading what is there', 'submitting'])(
      'is closed after its tries when %s keeps failing, and the next book goes on',
      async (step) => {
        const queue = setup({ searchMs: 1 });
        const { service, auth, requests, items } = queue;
        const fail = failingFor(service, 1);
        if (step === 'finding the requester') {
          auth.findActingUser.mockImplementation(((userId: number) => (userId === 7 ? fail(1) : USER)) as never);
        } else if (step === 'reading what is there') {
          requests.checkAvailability.mockImplementation((queries) => {
            if (queries[0]!.title === 'A') fail(1);
            return queries.map(() => none);
          });
        } else {
          const submit = requests.submit.getMockImplementation()!;
          requests.submit.mockImplementation((dto) => {
            if (dto.title === 'A') fail(1);
            return submit(dto);
          });
        }
        await twoUsers(queue);
        await service.kick();
        await vi.waitFor(() => expect(items[1]!.status).toBe('done'));

        expect(items[1]!.halves[0]!.outcome).toBe('requested');
        expect(items[0]!.halves).toEqual([expect.objectContaining({ outcome: 'failed', message: BULK_ITEM_FAILED_MESSAGE })]);
      },
    );

    it.each([
      ['its tries run out', false],
      ['its requester can no longer sign in', true],
    ])('closes as failed, not requested, when %s after its own request was cancelled', async (_how, signedOut) => {
      const { service, start, repository, requests, auth, items, searches, sleeps } = setup({ searchMs: 1 });
      service.kick = () => null;
      await service.enqueue({ action: 'both', items: [book('A')] }, USER);
      items[0]!.status = 'running';
      searches.push({ requestId: 500, title: 'A ebook', start: 0, end: 1, bulkItemId: 1 });
      searches.push({ requestId: 501, title: 'A audiobook', start: 0, end: 1, bulkItemId: 1 });
      repository.findRequestStatuses.mockImplementation((ids: number[]) => new Map(ids.map((id) => [id, id === 500 ? 'cancelled' : 'grabbed'])));
      if (signedOut) auth.findActingUser.mockReturnValue(null as never);
      else {
        requests.checkAvailability.mockImplementation(() => {
          throw new Error('provider down');
        });
      }
      await start().kick();
      await vi.waitFor(() => expect(items[0]!.status).toBe('done'));

      expect(items[0]!.halves.map((half) => [half.mediaKind, half.outcome, half.requestId])).toEqual([
        ['ebook', 'failed', null],
        ['audiobook', 'requested', 501],
      ]);
      expect(sleeps).toContain(BULK_MIN_GAP_MS);
    });

    it.each(['ebook', 'both'] as const)(
      'keeps its own request when nothing else shows it any more, asking only for what is missing (%s)',
      async (action) => {
        const { service, start, repository, requests, items, searches } = setup({ searchMs: 1 });
        service.kick = () => null;
        await service.enqueue({ action, items: [book('A')] }, USER);
        items[0]!.status = 'running';
        searches.push({ requestId: 500, title: 'A ebook', start: -1, end: -1, bulkItemId: 1 });
        const statuses = repository.findRequestStatuses.getMockImplementation()!;
        repository.findRequestStatuses.mockImplementation((ids) => {
          const found = statuses(ids);
          if (found.has(500)) found.set(500, 'available');
          return found;
        });
        await start().kick();

        expect(requests.submitPair).not.toHaveBeenCalled();
        expect(requests.submit.mock.calls.map(([dto]) => dto.mediaKind)).toEqual(action === 'both' ? ['audiobook'] : []);
        expect(items[0]!.halves[0]).toMatchObject({ mediaKind: 'ebook', outcome: 'requested', requestId: 500 });
        expect(items[0]!.halves.every((half) => half.outcome === 'requested')).toBe(true);
      },
    );

    it('leaves no outage clock behind once the database answers and only set aside books are left', async () => {
      const { service, repository, requests, items, batches } = setup({ searchMs: 1 });
      service.kick = () => null;
      await service.enqueue({ action: 'ebook', items: [book('A')] }, USER);
      delete (service as { kick?: unknown }).kick;
      batches.get(1)!.outageSince = new Date(-BULK_OUTAGE_LIMIT_MS - 1);
      requests.submit.mockImplementation(() => {
        throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
      });
      repository.finishItem.mockImplementation(() => {
        throw new Error('invalid row');
      });
      const nextItem = repository.nextItem.getMockImplementation()!;
      let emptied = false;
      repository.nextItem.mockImplementation((aside) => {
        const next = nextItem(aside);
        if (!next) {
          emptied = true;
          service.onModuleDestroy();
        }
        return next;
      });
      await service.kick();
      await vi.waitFor(() => expect(emptied).toBe(true));
      await vi.waitFor(() => expect(service.kick()).toBeNull());
      await new Promise((resolve) => setTimeout(resolve));

      expect(items[0]!.status).toBe('running');
      expect(repository.findOutageSince()).toBeNull();
    });

    it('follows a request made again by hand, not its own cancelled one', async () => {
      const { service, start, repository, requests, items, searches } = setup({
        searchMs: 1,
        availability: () => ({ ...none, existingRequestId: 901, existingRequestStatus: 'searching', alreadySubscribed: true }),
      });
      service.kick = () => null;
      await service.enqueue({ action: 'ebook', items: [book('A')] }, USER);
      items[0]!.status = 'running';
      searches.push({ requestId: 900, title: 'A ebook', start: 0, end: 1, bulkItemId: 1 });
      searches.push({ requestId: 901, title: 'A ebook', start: 0, end: 1 });
      repository.findRequestStatuses.mockImplementation((ids: number[]) => new Map(ids.map((id) => [id, id === 900 ? 'cancelled' : 'grabbed'])));
      await start().kick();

      expect(requests.submit).not.toHaveBeenCalled();
      expect(items[0]!.halves.map((half) => [half.outcome, half.reason, half.requestId])).toEqual([['skipped', 'requested', 901]]);
    });
  });

  it('starts the queue again by itself after it stopped on an error, instead of waiting for the next submission', async () => {
    const { service, repository, items, sleeps } = setup({ searchMs: 1 });
    service.kick = () => null;
    await service.enqueue({ action: 'ebook', items: [book('A')] }, USER);
    repository.nextItem.mockImplementationOnce(() => {
      throw new Error('connection reset');
    });
    delete (service as { kick?: unknown }).kick;
    await service.kick();
    await vi.waitFor(() => expect(items[0]!.status).toBe('done'));
    expect(sleeps).toContain(BULK_RETRY_MS);
  });

  it('takes turns between batches, so one long batch does not hold everyone else back', async () => {
    const { service, searches } = setup({ searchMs: 1 });
    service.kick = () => null;
    await service.enqueue({ action: 'ebook', items: [book('A1'), book('A2'), book('A3')] }, USER);
    await service.enqueue({ action: 'ebook', items: [book('B1')] }, { id: 8 } as never);
    delete (service as { kick?: unknown }).kick;
    await service.kick();
    expect(searches.map((search) => search.title)).toEqual(['A1 ebook', 'B1 ebook', 'A2 ebook', 'A3 ebook']);
  });

  it('skips what is owned or requested and asks for the rest, without requestAnyway', async () => {
    const { service, requests } = setup({
      availability: (title, kind) =>
        kind === 'ebook'
          ? { ...none, ownedBookId: 4 }
          : title === 'B'
            ? { ...none, existingRequestId: 77, existingRequestStatus: 'searching', alreadySubscribed: true }
            : none,
    });
    const a = await service.submitItem('both', book('A'), USER);
    expect(a.halves.map((half) => [half.mediaKind, half.outcome, half.reason])).toEqual([
      ['ebook', 'skipped', 'owned'],
      ['audiobook', 'requested', null],
    ]);
    expect(requests.submit).toHaveBeenCalledWith(
      expect.objectContaining({ mediaKind: 'audiobook', targetBookId: 4, fromBookPage: true, language: 'en' }),
      USER,
    );
    expect(requests.submit.mock.calls.every(([dto]) => !('requestAnyway' in (dto as object)))).toBe(true);

    const b = await service.submitItem('both', book('B'), USER);
    expect(b.halves.map((half) => [half.reason, half.requestId, half.requestVisible])).toEqual([
      ['owned', null, false],
      ['requested', 77, true],
    ]);
  });

  it('sends both media as one pair when neither is on the shelf', async () => {
    const { service, requests } = setup();
    const result = await service.submitItem('both', book('A', { language: 'fr' }), USER);
    expect(requests.submitPair).toHaveBeenCalledWith(expect.objectContaining({ title: 'A', language: 'fr' }), USER);
    expect(requests.submit).not.toHaveBeenCalled();
    expect(result.halves.every((half) => half.outcome === 'requested')).toBe(true);
  });

  it('asks for a half-numbered book at its own position, and reads a position stored as a number', async () => {
    const { service, requests } = setup({ searchMs: 0 });
    await service.submitItem('ebook', book('Threshing Day', { seriesName: 'The Empyrean', seriesIndex: 3.5 }), USER);
    await service.submitItem('ebook', book('Onyx Storm', { seriesName: 'The Empyrean', seriesIndex: 3 }), USER);
    expect(requests.submit).toHaveBeenNthCalledWith(1, expect.objectContaining({ title: 'Threshing Day', seriesIndex: '3.5' }), USER);
    expect(requests.submit).toHaveBeenNthCalledWith(2, expect.objectContaining({ title: 'Onyx Storm', seriesIndex: '3' }), USER);
  });

  it('asks in the requester default language when the book names none', async () => {
    const { service, requests } = setup();
    await service.submitItem('ebook', book('A'), USER);
    expect(requests.checkAvailability).toHaveBeenCalledWith([expect.objectContaining({ language: 'en' })], USER);
    expect(requests.submit).toHaveBeenCalledWith(expect.objectContaining({ language: 'en' }), USER);
  });

  it('turns a "possibly owned" refusal into a skip', async () => {
    const { service, requests } = setup();
    requests.submit.mockRejectedValueOnce(new ConflictException({ message: 'maybe', errorCode: 'SUBMIT_POSSIBLY_OWNED', errorMeta: { bookId: 12 } }));
    const result = await service.submitItem('ebook', book('A'), USER);
    expect(result.halves[0]).toMatchObject({ outcome: 'skipped', reason: 'possiblyOwned', bookId: 12 });
  });

  it('stops the batch at the self-serve limit, closing what is left', async () => {
    const lines: string[] = [];
    vi.spyOn(Logger.prototype, 'log').mockImplementation((line: unknown) => void lines.push(String(line)));
    const { service, requests, items, batches } = setup({ searchMs: 1 });
    requests.submit.mockRejectedValueOnce(new ForbiddenException({ message: 'limit', errorCode: 'SUBMIT_SELF_SERVE_LIMIT' }));
    service.kick = () => null;
    await service.enqueue({ action: 'ebook', items: [book('A'), book('B'), book('C')] }, USER);
    delete (service as { kick?: unknown }).kick;
    await service.kick();
    expect(batches.get(1)!.stoppedReason).toBe('selfServeLimit');
    expect(items.map((item) => item.halves[0]?.reason)).toEqual(['selfServeLimit', 'selfServeLimit', 'selfServeLimit']);
    expect(requests.submit).toHaveBeenCalledTimes(1);
    expect(lines.filter((line) => line.startsWith('[book_request.bulk] [end]'))).toEqual([expect.stringMatching(/reason=selfServeLimit/)]);
    vi.restoreAllMocks();
  });

  it('tracks a "complete" only when each half is on the shelf or requested', async () => {
    const owned = setup({ availability: (_title, kind) => (kind === 'ebook' ? { ...none, ownedBookId: 4 } : none) });
    const tracked = await owned.service.submitItem('complete', book('A'), USER);
    expect(tracked.completionId).toBe(500);
    expect(owned.completions.start).toHaveBeenCalledWith({
      userId: 7,
      title: 'A',
      ebook: { requestId: null, bookId: 4 },
      audiobook: { requestId: 100, bookId: null },
    });

    const maybe = setup({ availability: (_title, kind) => (kind === 'ebook' ? { ...none, possiblyOwnedBookId: 4 } : none) });
    const untracked = await maybe.service.submitItem('complete', book('A'), USER);
    expect(untracked.completionId).toBeNull();
    expect(maybe.completions.start).not.toHaveBeenCalled();
  });

  it('never follows a request somebody else made and the requester has not joined', async () => {
    const foreign = setup({
      availability: (_title, kind) =>
        kind === 'ebook'
          ? { ...none, ownedBookId: 4 }
          : { ...none, existingRequestId: 77, existingRequestStatus: 'searching', alreadySubscribed: false },
    });
    const result = await foreign.service.submitItem('complete', book('A'), USER);
    expect(result.halves[1]).toMatchObject({ reason: 'requested', requestId: null, requestVisible: false });
    expect(result.completionId).toBeNull();
    expect(foreign.completions.start).not.toHaveBeenCalled();

    const joined = setup({
      availability: (_title, kind) =>
        kind === 'ebook'
          ? { ...none, ownedBookId: 4 }
          : { ...none, existingRequestId: 77, existingRequestStatus: 'searching', alreadySubscribed: true },
    });
    await joined.service.submitItem('complete', book('A'), USER);
    expect(joined.completions.start).toHaveBeenCalledWith(expect.objectContaining({ audiobook: { requestId: 77, bookId: null } }));
  });

  it('refuses "complete" up front, before any request goes out, to an account that may not make read-alongs', async () => {
    for (const permissions of [
      [Permission.BookRequestAccess],
      [Permission.BookRequestAccess, Permission.LibraryGenerateReadAloud, Permission.DemoRestricted],
    ]) {
      const { service, repository, requests } = setup();
      const user = { id: 7, isSuperuser: false, permissions } as never;
      const error = await service.enqueue({ action: 'complete', items: [book('A')] }, user).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ForbiddenException);
      expect((error as ForbiddenException).getResponse()).toMatchObject({ errorCode: GET_COMPLETE_NEEDS_READ_ALONG_ERROR_CODE });
      expect(repository.createBatch).not.toHaveBeenCalled();
      expect(requests.checkAvailability).not.toHaveBeenCalled();
    }
  });

  it('still takes plain requests from that account, and "complete" from one that may make read-alongs', async () => {
    const { service, repository } = setup();
    service.kick = () => null;
    await service.enqueue({ action: 'both', items: [book('A')] }, {
      id: 7,
      isSuperuser: false,
      permissions: [Permission.BookRequestAccess],
    } as never);
    await service.enqueue({ action: 'complete', items: [book('B')] }, {
      id: 7,
      isSuperuser: false,
      permissions: [Permission.BookRequestAccess, Permission.LibraryGenerateReadAloud],
    } as never);
    expect(repository.createBatch).toHaveBeenCalledTimes(2);
  });

  it('refuses an empty or oversized batch and hides another user batch', async () => {
    const { service } = setup();
    await expect(service.enqueue({ action: 'ebook', items: [] }, USER)).rejects.toThrow('at least one');
    await expect(service.enqueue({ action: 'ebook', items: Array.from({ length: 101 }, (_, i) => book(String(i))) }, USER)).rejects.toThrow(
      'At most',
    );
    service.kick = () => null;
    const batch = await service.enqueue({ action: 'ebook', items: [book('A')] }, USER);
    await expect(service.getBatch(batch.id, { id: 8 } as never)).rejects.toThrow('not found');
  });

  it("never names another person's request in a batch, even one stored before that was enforced", async () => {
    const { service, items } = setup();
    service.kick = () => null;
    const batch = await service.enqueue({ action: 'ebook', items: [book('A')] }, USER);
    items[0]!.halves = [
      { mediaKind: 'ebook', outcome: 'skipped', reason: 'requested', requestId: 41, requestVisible: false, bookId: null, message: null },
    ];
    const presented = await service.getBatch(batch.id, USER);
    expect(presented.items[0]!.halves).toEqual([expect.objectContaining({ reason: 'requested', requestId: null, requestVisible: false })]);
  });

  it('files each format where the form that picked the books said', async () => {
    const { service, requests } = setup({ searchMs: 1 });
    const destinations = { ebook: { targetLibraryId: 3, targetFolderId: 30, preferredFormats: ['epub'] }, audiobook: { targetLibraryId: 4 } };
    await service.submitItem('both', book('A', { destinations }), USER);
    expect(requests.submitPair).toHaveBeenCalledWith(
      expect.objectContaining({ ebook: { targetLibraryId: 3, targetFolderId: 30, preferredFormats: ['epub'] }, audiobook: { targetLibraryId: 4 } }),
      USER,
    );

    // Called outside the queue, so nothing paces the two books: A's search is let end before B is asked for.
    await service.sleep(1);
    await service.submitItem('audiobook', book('B', { destinations }), USER);
    expect(requests.submit).toHaveBeenCalledWith(expect.objectContaining({ mediaKind: 'audiobook', targetLibraryId: 4 }), USER);
    expect(requests.submit.mock.calls[0]![0]).not.toHaveProperty('targetFolderId');
  });
});
