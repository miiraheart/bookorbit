import { AlertBatch } from './watch-alerts';
import { WatchAuthorService } from './watch-author.service';

const NOW = new Date('2026-12-11T12:00:00Z');

function book(id: number, title: string, release: string | null) {
  return { id, title, slug: `b-${id}`, release_date: release, image: null, contributions: [], audio: [], ebook: [], book_series: [] };
}

function setup(options: { seen?: number[]; shelf?: { bookId: number; title: string }[]; covered?: number[] } = {}) {
  const seen = new Set((options.seen ?? []).map((id) => `author-book:3:${id}`));
  const created: Record<string, unknown>[] = [];
  const follow = {
    id: 3,
    userId: 7,
    kind: 'author',
    title: 'Pierce Brown',
    authorName: 'Pierce Brown',
    authorSlug: 'pierce-brown',
    hardcoverAuthorId: 77,
    formats: ['ebook'],
    scope: 'alerts',
    alertBelowWish: false,
    cutoffTiers: {},
    patienceDays: null,
    language: null,
    stoppedAt: null,
  };
  const repository = {
    activeAuthorFollow: vi.fn(() => Promise.resolve(null)),
    activeAuthorFollows: vi.fn(() => Promise.resolve([follow])),
    create: vi.fn((row: Record<string, unknown>) => {
      created.push(row);
      return Promise.resolve(row.kind === 'author' ? 3 : 100 + created.length);
    }),
    find: vi.fn(() => Promise.resolve(follow)),
    recordEvent: vi.fn((event: { dedupeKey: string }) => {
      const fresh = !seen.has(event.dedupeKey);
      seen.add(event.dedupeKey);
      return Promise.resolve(fresh);
    }),
    children: vi.fn(() => Promise.resolve([])),
    watchedHardcoverBooks: vi.fn(() => Promise.resolve(new Set(options.covered ?? []))),
    update: vi.fn(() => Promise.resolve()),
    tracksOf: vi.fn(() => Promise.resolve([])),
  };
  const shelf = { booksByAuthor: vi.fn(() => Promise.resolve(options.shelf ?? [])) };
  const client = {
    authorBooks: vi.fn(() =>
      Promise.resolve({
        ok: true,
        value: {
          id: 77,
          name: 'Pierce Brown',
          slug: 'pierce-brown',
          books: [
            book(1, 'Red Rising', '2014-01-28'),
            book(2, 'Red God', '2027-03-01'),
            book(3, 'Light Bringer', '2026-11-20'),
            book(4, 'Untitled', null),
          ],
        },
      }),
    ),
  };
  const catalog = { apiKey: vi.fn(() => Promise.resolve('key')), tokenRefused: vi.fn(() => Promise.resolve()) };
  const service = new WatchAuthorService(repository as never, shelf as never, {} as never, client as never, catalog as never, {} as never);
  service.now = () => NOW;
  return { service, repository, created, client, catalog };
}

describe('WatchAuthorService', () => {
  it('follows an author and watches only the books still to come, without alerts', async () => {
    const { service, created } = setup();
    await service.follow({ slug: 'pierce-brown', formats: ['ebook'], scope: 'alerts' }, { id: 7 } as never);
    expect(created[0]).toMatchObject({ kind: 'author', hardcoverAuthorId: 77, authorSlug: 'pierce-brown' });
    expect(created.slice(1).map((row) => row.hardcoverBookId)).toEqual([2]);
  });

  it('announces a new dated book on a later pass, skipping ones on the shelf or already watched', async () => {
    const { service, created } = setup({ seen: [1, 2], shelf: [{ bookId: 50, title: 'Red Rising' }] });
    const batch = new AlertBatch();
    await service.syncAll(batch, { ebook: [], audiobook: [] });
    expect(created.map((row) => row.hardcoverBookId)).toEqual([3]);
    expect(created[0]).toMatchObject({ kind: 'book', parentId: 3, title: 'Light Bringer', releaseDate: '2026-11-20' });

    const covered = setup({ seen: [1, 2], covered: [3] });
    await covered.service.syncAll(new AlertBatch(), { ebook: [], audiobook: [] });
    expect(covered.created).toEqual([]);
  });

  it('reports a refused key and stops', async () => {
    const { service, client, catalog, created } = setup();
    client.authorBooks.mockResolvedValue({ ok: false, reason: 'unauthorized' } as never);
    await service.syncAll(new AlertBatch(), { ebook: [], audiobook: [] });
    expect(catalog.tokenRefused).toHaveBeenCalled();
    expect(created).toEqual([]);
  });
});
