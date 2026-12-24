import { BadRequestException, ConflictException, ForbiddenException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { Permission } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';

import { READ_ALOUD_LANGUAGE_REQUIRED_ERROR } from '@bookorbit/types';

import type { CompletionRow } from './book-completion.repository';
import { BookCompletionService } from './book-completion.service';
import type { RequestSnapshot } from './completion-steps';

const NOW = new Date('2026-12-11T12:00:00Z');
const BEFORE_ASK = '2026-12-01T09:00:00Z';
const AFTER_ASK = '2026-12-11T12:30:00Z';
function person(permissions: Permission[]): RequestUser {
  return { id: 7, isSuperuser: false, permissions } as unknown as RequestUser;
}
/** Every right each step needs when done by hand. */
const USER = person([Permission.BookRequestAccess, Permission.LibraryEditMetadata, Permission.LibraryGenerateReadAloud]);
const REQUEST_ONLY = person([Permission.BookRequestAccess]);

function row(overrides: Partial<CompletionRow> = {}): CompletionRow {
  return {
    id: 1,
    userId: 7,
    title: 'Circe',
    ebookRequestId: 11,
    audiobookRequestId: 12,
    ebookBookId: null,
    audiobookBookId: null,
    state: 'waiting',
    reason: null,
    readAlongJobId: null,
    bothLandedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function setup(
  state: {
    requests?: Record<number, RequestSnapshot>;
    linked?: boolean;
    paired?: number | null;
    job?: { id: string; status: string } | null;
    user?: RequestUser | null;
    visible?: number[];
    goneBooks?: number[];
    /** Books merged away, each with the book it was merged into. */
    mergedBooks?: Record<number, number>;
    pairedAt?: string;
    /** The EPUB the stored pair reads once looked up, or null when that file cannot be found again. */
    pairedFile?: number | null;
    pairedLanguage?: string;
  } = {},
) {
  const rows = new Map<number, CompletionRow>();
  const repository = {
    create: vi.fn((values: Partial<CompletionRow>) => {
      const id = rows.size + 1;
      rows.set(id, row({ id, ...values }));
      return id;
    }),
    findById: vi.fn((id: number) => rows.get(id) ?? null),
    findOpenMatching: vi.fn(() => null as CompletionRow | null),
    update: vi.fn((id: number, patch: Partial<CompletionRow>) => {
      rows.set(id, { ...rows.get(id)!, ...patch, updatedAt: NOW });
    }),
    findRequests: vi.fn((ids: number[]) => new Map(ids.flatMap((id) => (state.requests?.[id] ? [[id, state.requests[id]] as const] : [])))),
    areLinked: vi.fn(() => state.linked ?? false),
    findPlainEpubFileId: vi.fn(() => 9001 as number | null),
    findLatestJob: vi.fn(() => state.job ?? null),
    findJobStatuses: vi.fn((ids: string[]) => new Map(ids.map((id) => [id, state.job?.status ?? 'queued']))),
    findOpen: vi.fn(() => [...rows.values()]),
    expireStale: vi.fn(() => [] as number[]),
    findRecent: vi.fn(() => [...rows.values()]),
  };
  const auth = { findActingUser: vi.fn(() => (state.user === undefined ? USER : state.user)) };
  const pairs = { pair: vi.fn(() => ({})) };
  const pairStore = {
    read: vi.fn(() => ({
      pairs: state.paired
        ? { '20': { ebookBookId: state.paired, pairedAt: state.pairedAt ?? BEFORE_ASK, language: state.pairedLanguage ?? null } }
        : {},
    })),
    resolvePairs: vi.fn(([audiobookBookId]: number[]) => {
      if (state.paired === undefined || state.paired === null) return [];
      const lost = state.pairedFile === null;
      const ebookBookId = lost ? state.paired : (state.mergedBooks?.[state.paired] ?? state.paired);
      return [
        { pair: { audiobookBookId, ebookBookId, ebookFileId: state.pairedFile ?? 9001 }, state: lost ? 'needs_attention' : 'ok', repaired: false },
      ];
    }),
    currentBookId: vi.fn((id: number) => state.mergedBooks?.[id] ?? ((state.goneBooks ?? []).includes(id) ? null : id)),
  };
  const builds = {
    build: vi.fn(() => ({ id: 'job-1' })),
    hasReadAlongFrom: vi.fn(() => false),
  };
  const links = { linkSameWorkAs: vi.fn(() => 'linked'), canLinkSameWorkAs: vi.fn(() => true) };
  const books = {
    visibleBookTitles: vi.fn((ids: number[]) => new Map(ids.filter((id) => !state.visible || state.visible.includes(id)).map((id) => [id, 'T']))),
  };
  const service = new BookCompletionService(
    repository as never,
    auth as never,
    pairs as never,
    pairStore as never,
    builds as never,
    links as never,
    books as never,
  );
  service.now = () => NOW;
  return { service, repository, pairs, pairStore, builds, links, rows };
}

const available = {
  11: { status: 'available', matchedBookId: 10, failureCode: null },
  12: { status: 'available', matchedBookId: 20, failureCode: null },
};

describe('BookCompletionService', () => {
  it('records the books once both requests land, then waits for the link', async () => {
    const { service, rows } = setup({ requests: available });
    const id = await service.start({ userId: 7, title: 'Circe', ebook: { requestId: 11, bookId: null }, audiobook: { requestId: 12, bookId: null } });
    expect(rows.get(id)).toMatchObject({ state: 'linking', ebookBookId: 10, audiobookBookId: 20, bothLandedAt: NOW });
  });

  it('tracks a book asked for twice only once', async () => {
    const { service, repository } = setup();
    repository.findOpenMatching.mockResolvedValueOnce(row({ id: 42 }));
    const id = await service.start({ userId: 7, title: 'Circe', ebook: { requestId: 11, bookId: null }, audiobook: { requestId: null, bookId: 5 } });
    expect(id).toBe(42);
    expect(repository.findOpenMatching).toHaveBeenCalledWith(7, {
      ebook: { requestId: 11, bookId: null },
      audiobook: { requestId: null, bookId: 5 },
    });
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('pairs linked editions through the pair service with the plain EPUB', async () => {
    const { service, pairs, rows } = setup({ requests: available, linked: true });
    rows.set(1, row({ state: 'linking' }));
    await service.advance(rows.get(1)!);
    expect(pairs.pair).toHaveBeenCalledWith(20, { ebookBookId: 10, ebookFileId: 9001 }, USER, { expected: { ebookBookId: null, pairedAt: null } });
    expect(rows.get(1)).toMatchObject({ state: 'pairing', ebookBookId: 10, audiobookBookId: 20 });
  });

  it('queues the read-along once paired and follows the job to ready', async () => {
    const state = { requests: available, linked: true, paired: 10, job: null as { id: string; status: string } | null };
    const { service, builds, rows } = setup(state);
    rows.set(1, row({ state: 'pairing' }));
    await service.advance(rows.get(1)!);
    expect(builds.build).toHaveBeenCalledWith({ audiobookBookId: 20, ebookBookId: 10, ebookFileId: 9001 }, USER);
    expect(rows.get(1)).toMatchObject({ state: 'building', readAlongJobId: 'job-1' });

    state.job = { id: 'job-1', status: 'completed' };
    await service.advance(rows.get(1)!);
    expect(rows.get(1)).toMatchObject({ state: 'ready', readAlongJobId: 'job-1' });
    expect(builds.build).toHaveBeenCalledTimes(1);
  });

  it('follows only a job made from the requested EPUB, never one another build made from a different file', async () => {
    const { service, repository, rows } = setup({ requests: available, linked: true, paired: 10, job: { id: 'job-1', status: 'completed' } });
    rows.set(1, row({ state: 'pairing' }));
    await service.advance(rows.get(1)!);
    expect(repository.findLatestJob).toHaveBeenCalledWith(20, NOW, 9001);
  });

  it('follows a job something else started instead of failing on the conflict', async () => {
    const { service, builds, rows } = setup({ requests: available, linked: true, paired: 10 });
    builds.build.mockRejectedValueOnce(new ConflictException('A read-aloud job is already active for this book'));
    rows.set(1, row({ state: 'pairing' }));
    await service.advance(rows.get(1)!);
    expect(rows.get(1)!.state).toBe('pairing');
  });

  it('waits for a worker that is down', async () => {
    const { service, builds, rows } = setup({ requests: available, linked: true, paired: 10 });
    builds.build.mockRejectedValueOnce(new ServiceUnavailableException('down'));
    rows.set(1, row({ state: 'pairing' }));
    await service.advance(rows.get(1)!);
    expect(rows.get(1)).toMatchObject({ state: 'pairing', reason: 'WORKER_UNAVAILABLE' });
  });

  it('names an unsupported language and leaves it for a few hours before trying again', async () => {
    const { service, builds, rows } = setup({ requests: available, linked: true, paired: 10 });
    builds.build.mockRejectedValue(new BadRequestException('QuartzNet15x5 does not support language "ja"'));
    rows.set(1, row({ state: 'pairing' }));
    await service.advance(rows.get(1)!);
    expect(rows.get(1)).toMatchObject({ state: 'attention', reason: 'UNSUPPORTED_LANGUAGE' });

    await service.advance(rows.get(1)!);
    expect(builds.build).toHaveBeenCalledTimes(1);

    rows.set(1, { ...rows.get(1)!, updatedAt: new Date(NOW.getTime() - 7 * 60 * 60_000) });
    await service.advance(rows.get(1)!);
    expect(builds.build).toHaveBeenCalledTimes(2);
  });

  it('asks for the language, in a code the page can word, when the book states none', async () => {
    const { service, builds, rows } = setup({ requests: available, linked: true, paired: 10 });
    builds.build.mockRejectedValueOnce(new BadRequestException({ message: 'no language', errorCode: READ_ALOUD_LANGUAGE_REQUIRED_ERROR }));
    rows.set(1, row({ state: 'pairing' }));
    await service.advance(rows.get(1)!);
    expect(rows.get(1)).toMatchObject({ state: 'attention', reason: 'LANGUAGE_REQUIRED' });
  });

  it('asks a person when the ebook has no plain EPUB', async () => {
    const { service, repository, rows } = setup({ requests: available, linked: true });
    repository.findPlainEpubFileId.mockResolvedValueOnce(null);
    rows.set(1, row({ state: 'linking' }));
    await service.advance(rows.get(1)!);
    expect(rows.get(1)).toMatchObject({ state: 'attention', reason: 'NO_PLAIN_EPUB' });
  });

  it('logs each move and each failure of an advance as the end or failure of that advance, with its duration', async () => {
    const lines: string[] = [];
    vi.spyOn(Logger.prototype, 'log').mockImplementation((line: unknown) => void lines.push(String(line)));
    vi.spyOn(Logger.prototype, 'warn').mockImplementation((line: unknown) => void lines.push(String(line)));
    const { service, pairs, rows } = setup({ requests: available, linked: true });
    rows.set(1, row({ state: 'linking' }));
    await service.advance(rows.get(1)!);
    pairs.pair.mockRejectedValueOnce(new Error('pair store down'));
    rows.set(2, row({ id: 2, state: 'linking' }));
    await service.advance(rows.get(2)!);

    expect(lines.some((line) => line.startsWith('[book_completion.state]'))).toBe(false);
    const moves = lines.filter((line) => line.startsWith('[book_completion.advance] [end]'));
    expect(moves.length).toBeGreaterThan(0);
    for (const line of moves) expect(line).toMatch(/completionId=\d+ from=\w+ to=\w+ reason=\S+ durationMs=\d+ /);
    expect(lines.find((line) => line.startsWith('[book_completion.pair] [end]'))).toMatch(/durationMs=\d+ /);
    for (const line of lines.filter((line) => line.includes('] [fail]'))) {
      expect(line).toMatch(/completionId=\d+ (audiobookBookId=\d+ ebookBookId=\d+ replacesEbookBookId=\S+ )?durationMs=\d+ errorClass=/);
    }
    expect(lines.some((line) => line.includes('] [fail]'))).toBe(true);
    vi.restoreAllMocks();
  });

  it('keeps a refused pair with the service sentence', async () => {
    const { service, pairs, rows } = setup({ requests: available, linked: true });
    pairs.pair.mockRejectedValueOnce(new BadRequestException('This book has no audiobook file'));
    rows.set(1, row({ state: 'linking' }));
    await service.advance(rows.get(1)!);
    expect(rows.get(1)).toMatchObject({ state: 'attention', reason: 'PAIR_REFUSED: This book has no audiobook file' });
  });

  it('shows each half, the pair and the read-along on the progress line', async () => {
    const { service, rows } = setup({ requests: available, paired: 10, job: { id: 'job-1', status: 'processing' } });
    rows.set(1, row({ state: 'building', ebookBookId: 10, audiobookBookId: 20, readAlongJobId: 'job-1' }));
    const [line] = await service.list(USER);
    expect(line).toMatchObject({
      state: 'building',
      ebook: { requestId: 11, status: 'available', bookId: 10 },
      audiobook: { requestId: 12, status: 'available', bookId: 20 },
      paired: true,
      readAlong: 'building',
    });
  });

  it('links two editions that were both already on the shelf, then pairs them', async () => {
    const { service, links, pairs, rows } = setup({ linked: false });
    rows.set(1, row({ ebookRequestId: null, audiobookRequestId: null, ebookBookId: 10, audiobookBookId: 20 }));
    await service.advance(rows.get(1)!);
    expect(links.linkSameWorkAs).toHaveBeenCalledWith(10, 20, USER);
    expect(pairs.pair).not.toHaveBeenCalled();
    expect(rows.get(1)!.state).toBe('linking');
  });

  it('asks a person when the editions cannot be linked because the group is full', async () => {
    const { service, links, rows } = setup();
    links.linkSameWorkAs.mockReturnValueOnce('group_full');
    rows.set(1, row({ ebookRequestId: null, audiobookRequestId: null, ebookBookId: 10, audiobookBookId: 20 }));
    await service.advance(rows.get(1)!);
    expect(rows.get(1)).toMatchObject({ state: 'attention', reason: 'NOT_LINKED_GROUP_FULL' });
  });

  it('builds the read-along of a book the missing format joined, without pairing it with itself', async () => {
    const { service, pairs, builds, rows } = setup({ requests: { 12: { status: 'available', matchedBookId: 10, failureCode: null } } });
    rows.set(1, row({ ebookRequestId: null, ebookBookId: 10 }));
    await service.advance(rows.get(1)!);
    expect(pairs.pair).not.toHaveBeenCalled();
    expect(builds.build).toHaveBeenCalledWith({ audiobookBookId: 10, ebookBookId: 10, ebookFileId: 9001 }, USER);
    expect(rows.get(1)!.state).toBe('building');
  });

  it('counts a read-along already made from the EPUB as ready', async () => {
    const { service, builds, rows } = setup({ requests: available, linked: true, paired: 10 });
    builds.hasReadAlongFrom.mockReturnValue(true);
    rows.set(1, row({ state: 'pairing' }));
    await service.advance(rows.get(1)!);
    expect(builds.build).not.toHaveBeenCalled();
    expect(rows.get(1)!.state).toBe('ready');
  });

  it('replaces the pair the audiobook had with another ebook when this was asked for, and logs it', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const { service, pairs, rows } = setup({ requests: available, linked: true, paired: 99 });
    rows.set(1, row({ state: 'linking' }));
    await service.advance(rows.get(1)!);
    expect(pairs.pair).toHaveBeenCalledWith(20, { ebookBookId: 10, ebookFileId: 9001 }, USER, {
      expected: { ebookBookId: 99, pairedAt: BEFORE_ASK },
    });
    expect(rows.get(1)).toMatchObject({ state: 'pairing', reason: null });
    const lines = log.mock.calls.map(([line]) => String(line)).filter((line) => line.startsWith('[book_completion.pair]'));
    expect(lines[0]).toMatch(/^\[book_completion\.pair\] \[start\] completionId=1 audiobookBookId=20 ebookBookId=10 replacesEbookBookId=99 - /);
    expect(lines[1]).toMatch(/^\[book_completion\.pair\] \[end\] completionId=1 .*replacesEbookBookId=99 durationMs=\d+ replaced=true - /);
    log.mockRestore();
  });

  it('logs a refused pairing as failed, with its error', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const { service, pairs, rows } = setup({ requests: available, linked: true, paired: 99 });
    pairs.pair.mockRejectedValueOnce(new ForbiddenException('No edit access'));
    rows.set(1, row({ state: 'linking' }));
    await service.advance(rows.get(1)!);
    expect(rows.get(1)!.reason).toBe('PAIR_REFUSED: No edit access');
    expect(log.mock.calls.map(([line]) => String(line))).toContainEqual(
      expect.stringMatching(
        /^\[book_completion\.pair\] \[fail\] completionId=1 audiobookBookId=20 ebookBookId=10 replacesEbookBookId=99 durationMs=\d+ errorClass=ForbiddenException error="No edit access" - /,
      ),
    );
    log.mockRestore();
  });

  it('keeps a pair made with another ebook after this was asked for, and stops', async () => {
    const { service, pairs, builds, rows } = setup({ requests: available, linked: true, paired: 99, pairedAt: AFTER_ASK });
    rows.set(1, row({ state: 'building', ebookBookId: 10, audiobookBookId: 20 }));
    await service.advance(rows.get(1)!);
    expect(pairs.pair).not.toHaveBeenCalled();
    expect(builds.build).not.toHaveBeenCalled();
    expect(rows.get(1)).toMatchObject({ state: 'attention', reason: 'PAIR_CHANGED' });
  });

  it('stays stopped when the newer pair is removed: only this ebook paired again carries it on', async () => {
    const { service, pairs, builds, rows } = setup({ requests: available, linked: true, paired: null });
    rows.set(1, row({ state: 'attention', reason: 'PAIR_CHANGED', ebookBookId: 10, audiobookBookId: 20, updatedAt: NOW }));
    await service.advance(rows.get(1)!);
    expect(pairs.pair).not.toHaveBeenCalled();
    expect(builds.build).not.toHaveBeenCalled();
    expect(rows.get(1)).toMatchObject({ state: 'attention', reason: 'PAIR_CHANGED' });
  });

  it('never overwrites a pair made after it was read: the next pass decides afresh', async () => {
    const { service, pairs, rows } = setup({ requests: available, linked: true, paired: 99 });
    pairs.pair.mockRejectedValueOnce(new ConflictException('The audiobook was paired again in the meantime'));
    rows.set(1, row({ state: 'linking' }));
    await service.advance(rows.get(1)!);
    expect(rows.get(1)).toMatchObject({ state: 'linking', reason: null });
  });

  it('logs the stored pair it overwrites, even one to an ebook no longer on the shelf', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const { service, pairs, rows } = setup({ requests: available, linked: true, paired: 99, pairedAt: AFTER_ASK, goneBooks: [99] });
    rows.set(1, row({ state: 'linking' }));
    await service.advance(rows.get(1)!);
    expect(pairs.pair).toHaveBeenCalledWith(20, { ebookBookId: 10, ebookFileId: 9001 }, USER, { expected: { ebookBookId: 99, pairedAt: AFTER_ASK } });
    const end = log.mock.calls.map(([line]) => String(line)).find((line) => line.startsWith('[book_completion.pair] [end]'));
    expect(end).toMatch(/replacesEbookBookId=99 durationMs=\d+ replaced=true - /);
    log.mockRestore();
  });

  it('asks whether the paired ebook is still there only when it is another ebook', async () => {
    const { service, pairStore, rows } = setup({ requests: available, linked: true, paired: 10 });
    rows.set(1, row({ state: 'pairing' }));
    await service.advance(rows.get(1)!);
    expect(pairStore.currentBookId).not.toHaveBeenCalled();
  });

  it('keeps a newer pair whose ebook was merged into another book, stopped or not', async () => {
    for (const before of [{ state: 'linking' as const }, { state: 'attention' as const, reason: 'PAIR_CHANGED' }]) {
      const { service, pairs, rows } = setup({ requests: available, linked: true, paired: 99, pairedAt: AFTER_ASK, mergedBooks: { 99: 98 } });
      rows.set(1, row({ ...before, updatedAt: NOW }));
      await service.advance(rows.get(1)!);
      expect(pairs.pair).not.toHaveBeenCalled();
      expect(rows.get(1)).toMatchObject({ state: 'attention', reason: 'PAIR_CHANGED' });
    }
  });

  it('carries on with a pair whose ebook was merged into the one asked for', async () => {
    const { service, pairs, builds, rows } = setup({
      requests: available,
      linked: true,
      paired: 99,
      pairedAt: AFTER_ASK,
      mergedBooks: { 99: 10 },
    });
    rows.set(1, row({ state: 'attention', reason: 'PAIR_CHANGED', updatedAt: NOW }));
    await service.advance(rows.get(1)!);
    expect(pairs.pair).not.toHaveBeenCalled();
    expect(builds.build).toHaveBeenCalled();
  });

  it('writes the pair again when its ebook was merged into the one asked for and its file cannot be found', async () => {
    const { service, pairs, builds, rows } = setup({
      requests: available,
      linked: true,
      paired: 99,
      pairedAt: AFTER_ASK,
      mergedBooks: { 99: 10 },
      pairedFile: null,
    });
    rows.set(1, row({ state: 'attention', reason: 'PAIR_CHANGED', updatedAt: NOW }));
    await service.advance(rows.get(1)!);
    expect(builds.build).not.toHaveBeenCalled();
    expect(pairs.pair).toHaveBeenCalledWith(20, { ebookBookId: 10, ebookFileId: 9001 }, USER, { expected: { ebookBookId: 99, pairedAt: AFTER_ASK } });
    expect(rows.get(1)).toMatchObject({ state: 'pairing', reason: null });
  });

  it.each([
    ['fr', { language: 'fr' }],
    ['xx', {}],
  ])('writes a lost pair again with its language when read-along can read it: %s', async (pairedLanguage, kept) => {
    const { service, pairs, rows } = setup({
      requests: available,
      linked: true,
      paired: 99,
      mergedBooks: { 99: 10 },
      pairedFile: null,
      pairedLanguage,
    });
    rows.set(1, row({ state: 'pairing' }));
    await service.advance(rows.get(1)!);
    expect(pairs.pair).toHaveBeenCalledWith(20, { ebookBookId: 10, ebookFileId: 9001, ...kept }, USER, expect.anything());
  });

  it('never carries the language of another ebook over to the one asked for', async () => {
    const { service, pairs, rows } = setup({ requests: available, linked: true, paired: 99, pairedLanguage: 'fr' });
    rows.set(1, row({ state: 'linking' }));
    await service.advance(rows.get(1)!);
    expect(pairs.pair).toHaveBeenCalledWith(20, { ebookBookId: 10, ebookFileId: 9001 }, USER, expect.anything());
  });

  it('reads the EPUB the pair names, not the first one of the ebook', async () => {
    const { service, repository, builds, rows } = setup({ requests: available, linked: true, paired: 10, pairedFile: 9002 });
    rows.set(1, row({ state: 'pairing' }));
    await service.advance(rows.get(1)!);
    expect(repository.findLatestJob).toHaveBeenCalledWith(20, NOW, 9002);
    expect(builds.hasReadAlongFrom).toHaveBeenCalledWith(20, 9002);
    expect(builds.build).toHaveBeenCalledWith({ audiobookBookId: 20, ebookBookId: 10, ebookFileId: 9002 }, USER);
  });

  it('pairs again once stopped when the newer pair ebook has left the shelf', async () => {
    const { service, pairs, rows } = setup({ requests: available, linked: true, paired: 99, pairedAt: AFTER_ASK, goneBooks: [99] });
    rows.set(1, row({ state: 'attention', reason: 'PAIR_CHANGED', ebookBookId: 10, audiobookBookId: 20, updatedAt: NOW }));
    await service.advance(rows.get(1)!);
    expect(pairs.pair).toHaveBeenCalledWith(20, { ebookBookId: 10, ebookFileId: 9001 }, USER, { expected: { ebookBookId: 99, pairedAt: AFTER_ASK } });
  });

  it('carries on at once when the pair it stopped on is changed back', async () => {
    const { service, builds, rows } = setup({ requests: available, linked: true, paired: 10, pairedAt: AFTER_ASK });
    rows.set(1, row({ state: 'attention', reason: 'PAIR_CHANGED', updatedAt: NOW }));
    await service.advance(rows.get(1)!);
    expect(builds.build).toHaveBeenCalled();
  });

  it('pairs over a newer pair whose ebook is no longer on the shelf, which is no pair to keep', async () => {
    const { service, pairs, rows } = setup({ requests: available, linked: true, paired: 99, pairedAt: AFTER_ASK, goneBooks: [99] });
    rows.set(1, row({ state: 'linking' }));
    await service.advance(rows.get(1)!);
    expect(pairs.pair).toHaveBeenCalled();
    expect(rows.get(1)!.reason).not.toBe('PAIR_CHANGED');
  });

  it('carries on at once when a person links editions import pairing refused', async () => {
    const { service, pairs, rows } = setup({ requests: available, linked: true });
    rows.set(1, row({ state: 'attention', reason: 'NOT_LINKED_LANGUAGE', updatedAt: NOW }));
    await service.advance(rows.get(1)!);
    expect(pairs.pair).toHaveBeenCalled();
  });

  describe('for a requester without every right', () => {
    const onShelf = { ebookRequestId: null, audiobookRequestId: null, ebookBookId: 10, audiobookBookId: 20 };

    it('neither links, pairs nor builds for a requester who may only request, and says why', async () => {
      const { service, links, pairs, builds, rows } = setup({ user: REQUEST_ONLY });
      rows.set(1, row(onShelf));
      await service.advance(rows.get(1)!);
      expect(links.linkSameWorkAs).not.toHaveBeenCalled();
      expect(pairs.pair).not.toHaveBeenCalled();
      expect(builds.build).not.toHaveBeenCalled();
      expect(rows.get(1)).toMatchObject({ state: 'attention', reason: 'NO_PERMISSION_READ_ALONG' });
    });

    it('stops a requested pair of editions before pairing when the requester may not make read-alongs', async () => {
      const { service, pairs, rows } = setup({ requests: available, linked: true, user: person([Permission.LibraryEditMetadata]) });
      rows.set(1, row({ state: 'linking' }));
      await service.advance(rows.get(1)!);
      expect(pairs.pair).not.toHaveBeenCalled();
      expect(rows.get(1)).toMatchObject({ state: 'attention', reason: 'NO_PERMISSION_READ_ALONG' });
    });

    it('carries on once the right is granted, without waiting out the retry clock', async () => {
      const state = { requests: available, linked: true, user: REQUEST_ONLY as RequestUser | null };
      const { service, pairs, rows } = setup(state);
      rows.set(1, row({ state: 'linking' }));
      await service.advance(rows.get(1)!);
      state.user = USER;
      await service.advance(rows.get(1)!);
      expect(pairs.pair).toHaveBeenCalledWith(20, { ebookBookId: 10, ebookFileId: 9001 }, USER, { expected: { ebookBookId: null, pairedAt: null } });
    });

    it('pairs and builds without linking when the requester may not link, and keeps saying linking was skipped', async () => {
      const state = { paired: null as number | null, user: person([Permission.LibraryGenerateReadAloud]) };
      const { service, links, pairs, builds, rows } = setup(state);
      rows.set(1, row(onShelf));
      await service.advance(rows.get(1)!);
      expect(links.linkSameWorkAs).not.toHaveBeenCalled();
      expect(pairs.pair).toHaveBeenCalled();
      expect(rows.get(1)).toMatchObject({ state: 'pairing', reason: 'LINK_SKIPPED_NO_PERMISSION' });

      state.paired = 10;
      await service.advance(rows.get(1)!);
      expect(builds.build).toHaveBeenCalled();
      expect(rows.get(1)).toMatchObject({ state: 'building', reason: 'LINK_SKIPPED_NO_PERMISSION' });
    });

    it('never builds for a demo account, even a superuser one', async () => {
      const demo = { id: 7, isSuperuser: true, permissions: [Permission.DemoRestricted] } as unknown as RequestUser;
      const { service, pairs, builds, rows } = setup({ requests: available, linked: true, paired: 10, user: demo });
      rows.set(1, row({ state: 'pairing' }));
      await service.advance(rows.get(1)!);
      expect(pairs.pair).not.toHaveBeenCalled();
      expect(builds.build).not.toHaveBeenCalled();
      expect(rows.get(1)).toMatchObject({ state: 'attention', reason: 'NO_PERMISSION_READ_ALONG' });
    });

    it('skips the link it may not make for a book the requester cannot edit, then pairs and builds', async () => {
      const state = { paired: null as number | null };
      const { service, links, pairs, rows } = setup(state);
      links.canLinkSameWorkAs.mockReturnValue(false);
      rows.set(1, row(onShelf));
      await service.advance(rows.get(1)!);
      expect(links.linkSameWorkAs).not.toHaveBeenCalled();
      expect(pairs.pair).toHaveBeenCalled();
      expect(rows.get(1)).toMatchObject({ state: 'pairing', reason: 'LINK_SKIPPED_NO_ACCESS' });
    });

    it('never walks back to linking when a later step saves another reason, such as a worker that is down', async () => {
      const state = { paired: 10 as number | null };
      const { service, links, builds, rows } = setup(state);
      links.canLinkSameWorkAs.mockReturnValue(false);
      builds.build.mockRejectedValue(new ServiceUnavailableException('down'));
      rows.set(1, row({ ...onShelf, state: 'pairing' }));
      const seen: string[] = [];
      for (let pass = 0; pass < 3; pass++) {
        await service.advance(rows.get(1)!);
        seen.push(rows.get(1)!.state);
      }
      expect(seen).toEqual(['pairing', 'pairing', 'pairing']);
      expect(links.linkSameWorkAs).not.toHaveBeenCalled();
    });

    it('lets the next pass decide when a refusal still races past the check', async () => {
      const { service, links, rows } = setup();
      links.linkSameWorkAs.mockRejectedValueOnce(new ForbiddenException('You do not have editor access to this library'));
      rows.set(1, row(onShelf));
      await service.advance(rows.get(1)!);
      expect(rows.get(1)).toMatchObject({ state: 'linking', reason: null });
    });

    it('still asks a person when linking fails for any other reason', async () => {
      const { service, links, pairs, rows } = setup();
      links.linkSameWorkAs.mockRejectedValueOnce(new Error('database is gone'));
      rows.set(1, row(onShelf));
      await service.advance(rows.get(1)!);
      expect(pairs.pair).not.toHaveBeenCalled();
      expect(rows.get(1)).toMatchObject({ state: 'attention', reason: 'LINK_REFUSED' });
    });
  });

  it('asks a person, slowly, when the audiobook is already linked with another work', async () => {
    const { service, links, rows } = setup();
    links.linkSameWorkAs.mockReturnValue('linked_elsewhere');
    rows.set(1, row({ ebookRequestId: null, audiobookRequestId: null, ebookBookId: 10, audiobookBookId: 20 }));
    await service.advance(rows.get(1)!);
    expect(rows.get(1)).toMatchObject({ state: 'attention', reason: 'NOT_LINKED_LINKED_ELSEWHERE' });

    await service.advance(rows.get(1)!);
    expect(links.linkSameWorkAs).toHaveBeenCalledTimes(1);
  });

  it('never names a book the viewer cannot open', async () => {
    const { service, rows } = setup({ requests: available, paired: 10, visible: [20] });
    rows.set(1, row({ state: 'pairing', ebookBookId: 10, audiobookBookId: 20 }));
    const [line] = await service.list(USER);
    expect(line).toMatchObject({ ebook: { requestId: 11, bookId: null }, audiobook: { bookId: 20 }, paired: false });
  });

  it('reads an account loaded without a permission list as one with no rights, never as a crash', async () => {
    const bare = { id: 7, isSuperuser: false } as unknown as RequestUser;
    const { service, links, pairs, rows } = setup({ user: bare });
    rows.set(1, row({ ebookRequestId: null, audiobookRequestId: null, ebookBookId: 10, audiobookBookId: 20 }));
    await service.advance(rows.get(1)!);
    expect(links.linkSameWorkAs).not.toHaveBeenCalled();
    expect(pairs.pair).not.toHaveBeenCalled();
    expect(rows.get(1)).toMatchObject({ state: 'attention', reason: 'NO_PERMISSION_READ_ALONG' });
  });

  it('gives up on a "complete" a month old before each pass, and says so', async () => {
    const { service, repository } = setup();
    repository.expireStale.mockResolvedValueOnce([3, 4]);
    await service.advanceAll();
    expect(repository.expireStale).toHaveBeenCalledWith('EXPIRED');
    expect(repository.findOpen).toHaveBeenCalled();
  });

  it('says the account can no longer be used, not that it lost a right, when the requester is gone', async () => {
    const { service, pairs, links, rows } = setup({ requests: available, linked: true, user: null });
    rows.set(1, row({ state: 'linking' }));
    await service.advance(rows.get(1)!);
    expect(pairs.pair).not.toHaveBeenCalled();
    expect(links.canLinkSameWorkAs).not.toHaveBeenCalled();
    expect(rows.get(1)).toMatchObject({ state: 'attention', reason: 'USER_UNAVAILABLE' });
  });

  it('carries on at once when a requester who could not sign in comes back', async () => {
    const { service, pairs, rows } = setup({ requests: available, linked: true });
    rows.set(1, row({ state: 'attention', reason: 'USER_UNAVAILABLE', updatedAt: NOW }));
    await service.advance(rows.get(1)!);
    expect(pairs.pair).toHaveBeenCalled();
  });

  it('still follows and settles the job already running while the requester cannot sign in', async () => {
    const { service, rows } = setup({ requests: available, linked: true, paired: 10, job: { id: 'job-1', status: 'completed' }, user: null });
    rows.set(1, row({ state: 'building', ebookBookId: 10, audiobookBookId: 20, readAlongJobId: 'job-1' }));
    await service.advance(rows.get(1)!);
    expect(rows.get(1)).toMatchObject({ state: 'ready', readAlongJobId: 'job-1' });
  });
});
