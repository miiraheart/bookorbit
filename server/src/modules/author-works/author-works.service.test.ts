import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { RequestUser } from '../../common/types/request-user';
import { ProviderThrottleError } from '../metadata-fetch/provider-throttle.error';
import { candidate, entry, localBook } from './author-works.fixtures';
import { AuthorWorksService } from './author-works.service';

const user = { id: 7 } as RequestUser;
const AUTHOR = { id: 1385, name: 'China Miéville' };

function setup(hardcoverConfig = { enabled: true, apiKey: 'key' }) {
  const owned = localBook({ id: 40, title: 'The Scar' });
  const repo = {
    authorNames: vi.fn().mockResolvedValue([AUTHOR, { id: 1450, name: 'Mieville, China' }, { id: 9, name: 'Kate Brian' }]),
    firstAuthorOfBook: vi.fn().mockResolvedValue(AUTHOR),
    booksByAuthors: vi.fn().mockResolvedValue([owned]),
    findRequests: vi.fn().mockResolvedValue(new Map([['embassytown', { ebook: { id: 3, status: 'approved', selfServe: true } }]])),
  };
  const hardcover = {
    ownedBooks: vi.fn().mockResolvedValue([]),
    authors: vi
      .fn()
      .mockResolvedValue([
        candidate(84797, [
          entry({ id: 1, title: 'The Scar', slug: 'the-scar', users_count: 660 }),
          entry({ id: 2, title: 'Embassytown', slug: 'embassytown', users_count: 928 }),
          entry({ id: 3, title: 'Details', slug: 'details', users_count: 0 }),
          entry({ id: 4, title: 'Red Planets', slug: 'red-planets', users_count: 13 }, 'Editor'),
        ]),
      ]),
  };
  const providerConfig = { getConfig: vi.fn().mockResolvedValue({ hardcover: hardcoverConfig }) };
  const authors = { findOne: vi.fn().mockResolvedValue(AUTHOR) };
  const libraries = { findAccessibleLibraryIds: vi.fn().mockResolvedValue([1, 2]) };
  const requests = {
    checkAvailability: vi.fn((queries: unknown[]) =>
      Promise.resolve(queries.map(() => ({ ownedBookId: null, existingRequestId: null, existingRequestStatus: null, alreadySubscribed: false }))),
    ),
  };
  const service = new AuthorWorksService(
    repo as never,
    hardcover as never,
    providerConfig as never,
    authors as never,
    libraries as never,
    requests as never,
  );
  return { service, repo, hardcover, authors, requests };
}

describe('AuthorWorksService', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists the works most read first, with owned copies, her requests and the barely read flag', async () => {
    const { service, repo, hardcover, requests } = setup();

    const result = await service.forAuthor(user, 1385);

    expect(result).toMatchObject({ authorId: 1385, hardcoverAuthorId: 84797, reason: null });
    expect(result.works.map((work) => [work.slug, work.ownedBookIds, work.minor])).toEqual([
      ['embassytown', [], false],
      ['the-scar', [40], false],
      ['details', [], true],
    ]);
    expect(result.works[0]!.requests).toEqual({ ebook: { id: 3, status: 'approved', selfServe: true } });
    expect(repo.booksByAuthors).toHaveBeenCalledWith([1385, 1450], [1, 2]);
    expect(hardcover.authors).toHaveBeenCalledWith(
      { name: { _in: ['China Miéville', 'Mieville, China', 'China Mieville'] } },
      ['en'],
      'key',
      undefined,
    );
    expect(requests.checkAvailability.mock.calls[0]![0]).toContainEqual({
      title: 'Embassytown',
      author: 'Mieville, China',
      isbn13: null,
      mediaKind: 'audiobook',
      providerKey: 'hardcover',
      providerId: 'embassytown',
    });
  });

  it('asks Hardcover once per author and reads ownership and requests fresh every time', async () => {
    const { service, repo, hardcover } = setup();

    await service.forAuthor(user, 1385);
    await service.forBook(user, 12);

    expect(hardcover.authors).toHaveBeenCalledTimes(1);
    expect(repo.booksByAuthors).toHaveBeenCalledTimes(2);
    expect(repo.findRequests).toHaveBeenCalledTimes(2);
  });

  it('takes the author credited on an owned book before trying the name', async () => {
    const { service, repo, hardcover } = setup();
    repo.booksByAuthors.mockResolvedValue([localBook({ id: 40, title: 'The Scar', isbn13: '9780345454898' })]);
    hardcover.ownedBooks.mockResolvedValue([
      { isbn13: '9780345454898', slug: null, workId: 1, contributions: [{ contribution: 'Author', author: { id: 84797, name: 'China Miéville' } }] },
    ]);

    await service.forAuthor(user, 1385);

    expect(hardcover.ownedBooks).toHaveBeenCalledWith(['9780345454898'], [], 'key', undefined);
    expect(hardcover.authors).toHaveBeenCalledTimes(1);
    expect(hardcover.authors).toHaveBeenCalledWith({ id: { _eq: 84797 } }, ['en'], 'key', undefined);
  });

  it('stops asking Hardcover when the page is closed, and keeps nothing from the cut-off lookup', async () => {
    const { service, hardcover } = setup();
    const closed = new AbortController();
    hardcover.authors.mockImplementationOnce(() => {
      closed.abort();
      return Promise.reject(closed.signal.reason as Error);
    });

    await expect(service.forAuthor(user, 1385, closed.signal)).rejects.toThrow();
    expect(hardcover.authors).toHaveBeenCalledWith(expect.anything(), ['en'], 'key', closed.signal);

    expect(await service.forAuthor(user, 1385)).toMatchObject({ hardcoverAuthorId: 84797, reason: null });
    expect(hardcover.authors).toHaveBeenCalledTimes(2);
  });

  it('answers an empty list with a reason, never an error, and does not keep a failed answer', async () => {
    const { service, hardcover } = setup();
    hardcover.authors.mockRejectedValueOnce(new ProviderThrottleError(30));
    expect(await service.forAuthor(user, 1385)).toMatchObject({ reason: 'provider_throttled', works: [] });

    hardcover.authors.mockResolvedValueOnce(null);
    expect(await service.forAuthor(user, 1385)).toMatchObject({ reason: 'provider_unavailable', works: [] });

    expect((await service.forAuthor(user, 1385)).works).toHaveLength(3);
    expect(hardcover.authors).toHaveBeenCalledTimes(3);
  });

  it('shows nothing for an author it cannot tell from a namesake', async () => {
    const { service, hardcover } = setup();
    hardcover.authors.mockResolvedValue([candidate(1, [entry({ title: 'A Cookbook' })])]);

    expect(await service.forAuthor(user, 1385)).toMatchObject({ reason: 'author_unresolved', hardcoverAuthorId: null, works: [] });
  });

  it('never calls Hardcover when it is switched off, and answers a book without an author', async () => {
    const off = setup({ enabled: false, apiKey: 'key' });
    expect(await off.service.forAuthor(user, 1385)).toMatchObject({ reason: 'provider_disabled', works: [] });
    expect(off.hardcover.authors).not.toHaveBeenCalled();

    const orphan = setup();
    orphan.repo.firstAuthorOfBook.mockResolvedValue(null);
    expect(await orphan.service.forBook(user, 12)).toEqual({
      authorId: null,
      authorName: null,
      hardcoverAuthorId: null,
      reason: 'author_unresolved',
      works: [],
    });
  });
});
