import { BadRequestException, ConflictException, ServiceUnavailableException } from '@nestjs/common';

import type { CompletionRow } from './book-completion.repository';
import { BookCompletionService } from './book-completion.service';
import type { RequestSnapshot } from './completion-steps';

const NOW = new Date('2026-12-11T12:00:00Z');
const USER = { id: 7, isSuperuser: false } as never;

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
  state: { requests?: Record<number, RequestSnapshot>; linked?: boolean; paired?: number | null; job?: { id: string; status: string } | null } = {},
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
    findJobStatuses: vi.fn(
      (ids: string[]) => new Map(ids.map((id) => [id, { status: state.job?.status ?? 'queued', stage: 'aligning', progress: 40 }])),
    ),
    findDownloads: vi.fn(() => new Map()),
    findOpen: vi.fn(() => [...rows.values()]),
    findRecent: vi.fn(() => [...rows.values()]),
  };
  const auth = { findActingUser: vi.fn(() => USER) };
  const pairs = { pair: vi.fn(() => ({})) };
  const pairStore = { read: vi.fn(() => ({ pairs: state.paired ? { '20': { ebookBookId: state.paired } } : {} })) };
  const builds = { build: vi.fn(() => ({ id: 'job-1' })), hasReadAlongFrom: vi.fn(() => false) };
  const links = { linkSameWork: vi.fn(() => 'linked') };
  const jobChanges = { notify: vi.fn() };
  const service = new BookCompletionService(
    repository as never,
    auth as never,
    pairs as never,
    pairStore as never,
    builds as never,
    links as never,
    jobChanges as never,
  );
  service.now = () => NOW;
  return { service, repository, pairs, builds, links, rows, jobChanges };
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
    expect(repository.findOpenMatching).toHaveBeenCalledWith(7, { requestIds: [11], bookIds: [5] });
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('tells the Jobs area when a complete moves to another step', async () => {
    const { service, rows, jobChanges } = setup({ requests: available, linked: true });
    rows.set(1, row({ state: 'linking' }));
    await service.advance(rows.get(1)!);
    expect(jobChanges.notify).toHaveBeenCalledWith({ type: 'book-complete', ownerId: rows.get(1)!.userId, state: true });
  });

  it('pairs linked editions through the pair service with the plain EPUB', async () => {
    const { service, pairs, rows } = setup({ requests: available, linked: true });
    rows.set(1, row({ state: 'linking' }));
    await service.advance(rows.get(1)!);
    expect(pairs.pair).toHaveBeenCalledWith(20, { ebookBookId: 10, ebookFileId: 9001 }, USER);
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

  it('asks a person when the ebook has no plain EPUB', async () => {
    const { service, repository, rows } = setup({ requests: available, linked: true });
    repository.findPlainEpubFileId.mockResolvedValueOnce(null);
    rows.set(1, row({ state: 'linking' }));
    await service.advance(rows.get(1)!);
    expect(rows.get(1)).toMatchObject({ state: 'attention', reason: 'NO_PLAIN_EPUB' });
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
      readAlongStage: 'aligning',
      readAlongPercent: 40,
    });
  });

  it('shows the download of a half still in hand, and none once it is on the shelf', async () => {
    const { service, repository, rows } = setup({
      requests: {
        11: { status: 'approved', matchedBookId: null, failureCode: null },
        12: { status: 'available', matchedBookId: 20, failureCode: null },
      },
    });
    repository.findDownloads.mockReturnValueOnce(
      new Map([
        [11, { status: 'downloading', percent: 42 }],
        [12, { status: 'imported', percent: 100 }],
      ]),
    );
    rows.set(1, row({ state: 'waiting' }));
    const [line] = await service.list(USER);
    expect(line!.ebook.download).toEqual({ status: 'downloading', percent: 42 });
    expect(line!.audiobook.download).toBeNull();
    expect(line!.readAlongStage).toBeNull();
  });

  it('hides another user "complete"', async () => {
    const { service, rows } = setup();
    rows.set(1, row({ userId: 8 }));
    await expect(service.get(1, USER)).rejects.toThrow('Not found');
  });

  it('links two editions that were both already on the shelf, then pairs them', async () => {
    const { service, links, pairs, rows } = setup({ linked: false });
    rows.set(1, row({ ebookRequestId: null, audiobookRequestId: null, ebookBookId: 10, audiobookBookId: 20 }));
    await service.advance(rows.get(1)!);
    expect(links.linkSameWork).toHaveBeenCalledWith(10, 20, 7);
    expect(pairs.pair).not.toHaveBeenCalled();
    expect(rows.get(1)!.state).toBe('linking');
  });

  it('asks a person when the editions cannot be linked because the group is full', async () => {
    const { service, links, rows } = setup();
    links.linkSameWork.mockReturnValueOnce('group_full');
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

  it('carries on at once when a person links editions import pairing refused', async () => {
    const { service, pairs, rows } = setup({ requests: available, linked: true });
    rows.set(1, row({ state: 'attention', reason: 'NOT_LINKED_LANGUAGE', updatedAt: NOW }));
    await service.advance(rows.get(1)!);
    expect(pairs.pair).toHaveBeenCalled();
  });
});
