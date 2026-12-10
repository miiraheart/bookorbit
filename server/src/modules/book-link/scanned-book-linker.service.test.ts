import { Logger } from '@nestjs/common';

import type { WorkBookRow, WorkMatchRepository, WorkVisibility } from '../work-match/work-match.repository';
import { WorkMatchService } from '../work-match/work-match.service';
import { BookLinkService } from './book-link.service';
import { ScannedBookLinker } from './scanned-book-linker.service';

function book(overrides: Partial<WorkBookRow> & { bookId: number }): WorkBookRow {
  return {
    libraryId: 16,
    title: null,
    subtitle: null,
    authors: [],
    language: 'en',
    abridged: false,
    isbn10: null,
    isbn13: null,
    providerIds: [],
    formats: ['epub'],
    linkGroupId: null,
    ...overrides,
  };
}

/** The Harpman ebook already in the English library. */
const SHELF_EBOOK = book({
  bookId: 2588,
  title: 'I Who Have Never Known Men',
  authors: ['Jacqueline Harpman'],
  isbn13: '9781473570801',
});

/** A fresh Shelfmark download of it, as the scan read it from the epub. */
function download(overrides: Partial<WorkBookRow> = {}): WorkBookRow {
  return book({ bookId: 7001, libraryId: 17, title: 'I Who Have Never Known Men', authors: ['Jacqueline Harpman'], ...overrides });
}

function visibleTo(visibility: WorkVisibility, row: WorkBookRow): boolean {
  return visibility === null || visibility.libraryIds === null || visibility.libraryIds.includes(row.libraryId);
}

/** The real matcher and the real link service over a faked shelf. */
function setup(
  shelf: WorkBookRow[],
  linkMemberships: { bookId: number; groupId: number; leadBookId: number | null }[] = [],
  downloadFolders: number[] = [],
) {
  const libraryOf = (bookId: number) => shelf.find((row) => row.bookId === bookId)?.libraryId;
  const repo = {
    findBooks: vi.fn((ids: number[], visibility: WorkVisibility) =>
      Promise.resolve(shelf.filter((row) => ids.includes(row.bookId) && visibleTo(visibility, row))),
    ),
    findCandidates: vi.fn((_probe: unknown, visibility: WorkVisibility) => Promise.resolve(shelf.filter((row) => visibleTo(visibility, row)))),
    findLinkMembers: vi.fn((groupIds: number[], visibility: WorkVisibility) =>
      Promise.resolve(shelf.filter((row) => row.linkGroupId !== null && groupIds.includes(row.linkGroupId) && visibleTo(visibility, row))),
    ),
  };
  const linkRepo = {
    transaction: vi.fn(async (work: (tx: unknown) => Promise<unknown>) => work({})),
    findMemberships: vi.fn((ids: number[]) => Promise.resolve(linkMemberships.filter((row) => ids.includes(row.bookId)))),
    findMemberIds: vi.fn((groupIds: number[]) =>
      Promise.resolve(linkMemberships.filter((row) => groupIds.includes(row.groupId)).map((row) => row.bookId)),
    ),
    findBookLibraries: vi.fn().mockResolvedValue([]),
    createGroup: vi.fn().mockResolvedValue(40),
    addMembers: vi.fn().mockResolvedValue(undefined),
    findLibrariesLinkingNewBooks: vi.fn((ids: number[]) => Promise.resolve(new Set(ids.filter((id) => downloadFolders.includes(id))))),
    findBooksGroupedWithOwnLibraries: vi.fn((ids: number[]) =>
      Promise.resolve(
        new Set(
          ids.filter((id) => {
            const group = linkMemberships.find((row) => row.bookId === id)?.groupId;
            return linkMemberships.some((row) => row.groupId === group && !downloadFolders.includes(libraryOf(row.bookId) ?? -1));
          }),
        ),
      ),
    ),
  };
  const links = new BookLinkService(linkRepo as never, {} as never, { emitBookLinksChanged: vi.fn() } as never, { notifyChanged: vi.fn() } as never);
  const scanner = { setNewBookLinker: vi.fn() };
  const linker = new ScannedBookLinker(scanner as never, new WorkMatchService(repo as unknown as WorkMatchRepository), links, linkRepo as never);
  return { linker, repo, linkRepo, links, scanner };
}

beforeEach(() => {
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  vi.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});

afterEach(() => vi.restoreAllMocks());

describe('ScannedBookLinker', () => {
  it('registers itself with the scanner and lets go on shutdown', () => {
    const { linker, scanner } = setup([]);

    linker.onModuleInit();
    linker.onModuleDestroy();

    expect(scanner.setNewBookLinker).toHaveBeenNthCalledWith(1, expect.any(Function));
    expect(scanner.setNewBookLinker).toHaveBeenNthCalledWith(2, null);
  });

  it('links a scanned set of tracks titled after its first track to the audiobook already on the shelf', async () => {
    const audible = [{ provider: 'audible', id: 'B01N0PQ1T3' }];
    const shelf = book({ bookId: 2300, libraryId: 14, title: 'The Wild Robot', authors: ['Peter Brown'], formats: ['m4b'], providerIds: audible });
    const tracks = (fileCount: number) =>
      download({ title: 'The Wild Robot - Part 1', authors: ['Peter Brown'], formats: ['mp3'], fileCount, providerIds: audible });

    const set = setup([shelf, tracks(80)]);
    await expect(set.linker.linkNewBooks(17, [7001])).resolves.toMatchObject({ linked: 1, unmatched: 0 });
    expect(set.linkRepo.addMembers).toHaveBeenCalledWith({}, 40, [2300, 7001], null);

    const single = setup([shelf, tracks(1)]);
    await expect(single.linker.linkNewBooks(17, [7001])).resolves.toMatchObject({ linked: 0, unmatched: 1 });
  });

  it('links a download to the ebook in another library that shares its ISBN, as a system link', async () => {
    const { linker, linkRepo } = setup([SHELF_EBOOK, download({ title: 'I Who Have Never Known Men (Vintage)', isbn13: '9781473570801' })]);

    await expect(linker.linkNewBooks(17, [7001])).resolves.toMatchObject({ linked: 1, unmatched: 0 });

    expect(linkRepo.createGroup).toHaveBeenCalledWith({}, 2588, null);
    expect(linkRepo.addMembers).toHaveBeenCalledWith({}, 40, [2588, 7001], null);
  });

  it('logs both books, the group and the reason for every link it makes, so a bad run can be undone', async () => {
    const { linker, linkRepo } = setup([SHELF_EBOOK, download({ isbn13: '9781473570801' })]);
    linkRepo.findMemberships.mockResolvedValueOnce([]).mockResolvedValueOnce([{ bookId: 7001, groupId: 40, leadBookId: 2588 }]);
    const log = vi.mocked(Logger.prototype.log);

    await linker.linkNewBooks(17, [7001]);

    expect(log).toHaveBeenCalledWith(
      expect.stringMatching(
        /^\[book_link\.link_scanned\] \[end\] bookId=7001 libraryId=17 shelfBookId=2588 groupId=40 matchedOn=isbn confidence=certain /,
      ),
    );
  });

  it('does not link across media: an audiobook sharing the ISBN is left alone', async () => {
    const audiobook = { ...SHELF_EBOOK, bookId: 6618, libraryId: 14, formats: ['m4b'] };
    const { linker, linkRepo } = setup([audiobook, download({ isbn13: '9781473570801' })]);

    await expect(linker.linkNewBooks(17, [7001])).resolves.toMatchObject({ linked: 0, unmatched: 1 });
    expect(linkRepo.addMembers).not.toHaveBeenCalled();
  });

  it('does not link to a book in the same download library', async () => {
    const { linker, linkRepo } = setup([{ ...SHELF_EBOOK, libraryId: 17 }, download({ isbn13: '9781473570801' })]);

    await linker.linkNewBooks(17, [7001]);

    expect(linkRepo.addMembers).not.toHaveBeenCalled();
  });

  it.each([
    ['the download names an extra author', ['Jacqueline Harpman'], ['Jacqueline Harpman', 'Ros Schwartz']],
    ['the shelf book names an extra author', ['Jacqueline Harpman', 'Ros Schwartz'], ['Jacqueline Harpman']],
  ])('does not link on a title and one shared surname alone: %s', async (_case, shelfAuthors, downloadAuthors) => {
    const { linker, linkRepo } = setup([{ ...SHELF_EBOOK, isbn13: null, authors: shelfAuthors }, download({ authors: downloadAuthors })]);

    await expect(linker.linkNewBooks(17, [7001])).resolves.toMatchObject({ linked: 0, unmatched: 1 });
    expect(linkRepo.addMembers).not.toHaveBeenCalled();
  });

  it('does not link on the same title by exactly the same authors alone, only once an ISBN or edition id is shared as well', async () => {
    const titleOnly = setup([SHELF_EBOOK, download({ title: 'I WHO HAVE NEVER KNOWN MEN', authors: ['Harpman, Jacqueline'] })]);
    await expect(titleOnly.linker.linkNewBooks(17, [7001])).resolves.toMatchObject({ linked: 0, unmatched: 1 });
    expect(titleOnly.linkRepo.addMembers).not.toHaveBeenCalled();

    const withIsbn = setup([
      SHELF_EBOOK,
      download({ title: 'I WHO HAVE NEVER KNOWN MEN', authors: ['Harpman, Jacqueline'], isbn13: '9781473570801' }),
    ]);
    await expect(withIsbn.linker.linkNewBooks(17, [7001])).resolves.toMatchObject({ linked: 1 });
    expect(withIsbn.linkRepo.addMembers).toHaveBeenCalledWith({}, 40, [2588, 7001], null);

    const asin = [{ provider: 'amazon', id: 'B0CW1K2Y3Z' }];
    const withEditionId = setup([
      { ...SHELF_EBOOK, isbn13: null, providerIds: asin },
      download({ authors: ['Harpman, Jacqueline'], providerIds: asin }),
    ]);
    await expect(withEditionId.linker.linkNewBooks(17, [7001])).resolves.toMatchObject({ linked: 1 });
  });

  it('never links two volumes of a series that share a title', async () => {
    const volumeOne = book({ bookId: 3000, title: 'Saga (Volume 1)', authors: ['Brian K. Vaughan'], formats: ['cbz'] });
    const { linker, linkRepo } = setup([volumeOne, download({ title: 'Saga (Volume 2)', authors: ['Brian K. Vaughan'], formats: ['cbz'] })]);

    await linker.linkNewBooks(17, [7001]);

    expect(linkRepo.addMembers).not.toHaveBeenCalled();
  });

  it.each([
    ['an omnibus against its first volume', 'The Lord of the Rings', 'The Lord of the Rings: The Fellowship of the Ring'],
    ['an omnibus by its marker', 'The Lord of the Rings (Books 1-3)', 'The Lord of the Rings'],
    ['a box set', 'The Lord of the Rings (Box Set)', 'The Lord of the Rings'],
    ['one part against the whole book', 'Words of Radiance (Part One)', 'Words of Radiance'],
    ['part one against part two', 'Words of Radiance (Part One)', 'Words of Radiance (Part Two)'],
    ['two volumes numbered in roman', 'Les Rois maudits (Tome II)', 'Les Rois maudits (Tome III)'],
    ['an abridged edition against the full one', 'Dune (Abridged)', 'Dune'],
  ])('never links %s', async (_case, downloadTitle, shelfTitle) => {
    const shelf = book({ bookId: 3000, title: shelfTitle, authors: ['Some Author'] });
    const { linker, linkRepo } = setup([shelf, download({ title: downloadTitle, authors: ['Some Author'] })]);

    await expect(linker.linkNewBooks(17, [7001])).resolves.toMatchObject({ linked: 0, unmatched: 1 });
    expect(linkRepo.addMembers).not.toHaveBeenCalled();
  });

  it('never links the same title in another language, or when either side does not say its language', async () => {
    const french = setup([SHELF_EBOOK, download({ language: 'fre' })]);
    await expect(french.linker.linkNewBooks(17, [7001])).resolves.toMatchObject({ linked: 0, unmatched: 1 });

    const unknown = setup([SHELF_EBOOK, download({ language: 'und' })]);
    await expect(unknown.linker.linkNewBooks(17, [7001])).resolves.toMatchObject({ linked: 0, unmatched: 1 });

    expect(french.linkRepo.addMembers).not.toHaveBeenCalled();
    expect(unknown.linkRepo.addMembers).not.toHaveBeenCalled();
  });

  it('links on an ISBN shared within one medium even when the download does not say its language, since an ISBN names one edition', async () => {
    const { linker } = setup([SHELF_EBOOK, download({ isbn13: '9781473570801', language: null })]);

    await expect(linker.linkNewBooks(17, [7001])).resolves.toMatchObject({ linked: 1 });
  });

  it('does not link a download sharing an ISBN with a book of another title when either side does not say its language', async () => {
    const twilight = book({ bookId: 2588, title: 'Twilight', authors: ['Stephenie Meyer'], isbn13: '9780316015844', language: 'eee' });
    const breakingDawn = download({ title: 'Breaking Dawn', authors: ['Stephenie Meyer'], isbn13: '9780316015844', language: 'und' });
    const { linker, linkRepo } = setup([twilight, breakingDawn]);

    await expect(linker.linkNewBooks(17, [7001])).resolves.toMatchObject({ linked: 0, unmatched: 1 });
    expect(linkRepo.addMembers).not.toHaveBeenCalled();
    expect(linkRepo.createGroup).not.toHaveBeenCalled();
  });

  it.each([
    ['The Darkening', 'The Lightstruck', ['Sunya Mara'], '9781529355529', 'en'],
    ['Secret Vendetta (Vendetta Duet Book 1)', 'Silent Vendetta (Vendetta Duet Book 2)', ['Kathy Lockheart'], '9781955017220', 'en'],
    ["La cité de l'horizon", 'La cité des rêves', ['Gill, Anton'], '9782264019936', 'fr'],
    ['The Rule of Names', 'The Word of Unbinding', ['Ursula K. Le Guin'], '9780060914349', 'en'],
  ])(
    'does not link %s to a download of %s sharing its ISBN, though both state one language',
    async (shelfTitle, title, authors, isbn13, language) => {
      const shelved = book({ bookId: 2606, title: shelfTitle, authors, isbn13, language });
      const { linker, linkRepo } = setup([shelved, download({ title, authors, isbn13, language })]);

      await expect(linker.linkNewBooks(17, [7001])).resolves.toMatchObject({ linked: 0, unmatched: 1 });
      expect(linkRepo.addMembers).not.toHaveBeenCalled();

      const sameTitle = setup([shelved, download({ title: shelfTitle, authors, isbn13, language })]);
      await expect(sameTitle.linker.linkNewBooks(17, [7001])).resolves.toMatchObject({ linked: 1 });
    },
  );

  it('does not link on a shared ISBN when the download states another language', async () => {
    const { linker, linkRepo } = setup([SHELF_EBOOK, download({ isbn13: '9781473570801', language: 'fr' })]);

    await expect(linker.linkNewBooks(17, [7001])).resolves.toMatchObject({ linked: 0, unmatched: 1 });
    expect(linkRepo.addMembers).not.toHaveBeenCalled();
  });

  it('writes nothing when the download is already linked to that book', async () => {
    const { linker, linkRepo } = setup(
      [{ ...SHELF_EBOOK, linkGroupId: 270 }, download({ isbn13: '9781473570801', linkGroupId: 270 })],
      [
        { bookId: 2588, groupId: 270, leadBookId: 2588 },
        { bookId: 7001, groupId: 270, leadBookId: 2588 },
      ],
    );

    await expect(linker.linkNewBooks(17, [7001])).resolves.toMatchObject({ linked: 0, alreadyLinked: 1 });
    expect(linkRepo.addMembers).not.toHaveBeenCalled();
    expect(linkRepo.createGroup).not.toHaveBeenCalled();
  });

  it('matches a whole batch in one candidate query', async () => {
    const shelf = [SHELF_EBOOK, book({ bookId: 2600, title: 'Dune', authors: ['Frank Herbert'], isbn13: '9780441172719' })];
    const downloads = [
      download({ isbn13: '9781473570801' }),
      download({ bookId: 7002, title: 'Dune', authors: ['Frank Herbert'], isbn13: '9780441172719' }),
      download({ bookId: 7003, title: 'Something Else', authors: ['Nobody Known'] }),
    ];
    const { linker, repo } = setup([...shelf, ...downloads]);

    await expect(linker.linkNewBooks(17, [7001, 7002, 7003])).resolves.toMatchObject({ linked: 2, unmatched: 1 });
    expect(repo.findCandidates).toHaveBeenCalledTimes(1);
  });

  it('never throws: a failed lookup leaves the books unlinked', async () => {
    const { linker, repo } = setup([SHELF_EBOOK, download({ isbn13: '9781473570801' })]);
    repo.findCandidates.mockRejectedValue(new Error('connection reset'));

    await expect(linker.linkNewBooks(17, [7001])).resolves.toMatchObject({ linked: 0, failed: 1 });
  });

  it('goes on to the next book when one link fails', async () => {
    const shelf = [SHELF_EBOOK, book({ bookId: 2600, title: 'Dune', authors: ['Frank Herbert'], isbn13: '9780441172719' })];
    const { linker, links } = setup([
      ...shelf,
      download({ isbn13: '9781473570801' }),
      download({ bookId: 7002, title: 'Dune', authors: ['Frank Herbert'], isbn13: '9780441172719' }),
    ]);
    const linkSameWork = vi.spyOn(links, 'linkSameWork').mockRejectedValueOnce(new Error('deadlock')).mockResolvedValueOnce('linked');

    await expect(linker.linkNewBooks(17, [7001, 7002])).resolves.toMatchObject({ linked: 1, failed: 1 });
    expect(linkSameWork).toHaveBeenLastCalledWith(2600, 7002, null);
  });

  describe('with two download folders, 17 and 18', () => {
    /** The same epub in the legacy Readarr folder, sharing the download's ISBN. */
    const legacy = book({
      bookId: 2000,
      libraryId: 18,
      title: 'I Who Have Never Known Men',
      authors: ['Jacqueline Harpman'],
      isbn13: '9781473570801',
    });

    it('joins the work in the library proper, even when the other download folder matches more surely', async () => {
      const asin = [{ provider: 'amazon', id: 'B0CW1K2Y3Z' }];
      const { linker, linkRepo } = setup(
        [{ ...SHELF_EBOOK, isbn13: null, providerIds: asin }, legacy, download({ isbn13: '9781473570801', providerIds: asin })],
        [],
        [17, 18],
      );

      await expect(linker.linkNewBooks(17, [7001])).resolves.toMatchObject({ linked: 1 });
      expect(linkRepo.createGroup).toHaveBeenCalledWith({}, 2588, null);
      expect(linkRepo.addMembers).toHaveBeenCalledWith({}, 40, [2588, 7001], null);
    });

    it('starts no group of two downloads when only the other download folder holds the work', async () => {
      const { linker, linkRepo } = setup([legacy, download({ isbn13: '9781473570801' })], [], [17, 18]);

      await expect(linker.linkNewBooks(17, [7001])).resolves.toMatchObject({ linked: 0, deferred: 1, unmatched: 0 });
      expect(linkRepo.addMembers).not.toHaveBeenCalled();
    });

    it("joins a download in the other folder that is already grouped with the owner's own copy", async () => {
      const audiobook = book({
        bookId: 6618,
        libraryId: 14,
        title: 'I Who Have Never Known Men',
        authors: ['Jacqueline Harpman'],
        formats: ['m4b'],
        linkGroupId: 300,
      });
      const { linker, linkRepo } = setup(
        [audiobook, { ...legacy, linkGroupId: 300 }, download({ isbn13: '9781473570801' })],
        [
          { bookId: 6618, groupId: 300, leadBookId: 6618 },
          { bookId: 2000, groupId: 300, leadBookId: 6618 },
        ],
        [17, 18],
      );

      await expect(linker.linkNewBooks(17, [7001])).resolves.toMatchObject({ linked: 1 });
      expect(linkRepo.addMembers).toHaveBeenCalledWith({}, 300, [7001], null);
      expect(linkRepo.createGroup).not.toHaveBeenCalled();
    });

    it('moves on to the next copy when a group is full, and leaves a book already in another group for a person', async () => {
      const second = { ...SHELF_EBOOK, bookId: 2601, libraryId: 15 };
      const full = setup([SHELF_EBOOK, second, download({ isbn13: '9781473570801' })], [], [17, 18]);
      const linkSameWork = vi.spyOn(full.links, 'linkSameWork').mockResolvedValueOnce('group_full').mockResolvedValueOnce('linked');

      await expect(full.linker.linkNewBooks(17, [7001])).resolves.toMatchObject({ linked: 1, groupFull: 0 });
      expect(linkSameWork.mock.calls.map(([shelfBookId]) => shelfBookId)).toEqual([2588, 2601]);

      const elsewhere = setup([SHELF_EBOOK, second, download({ isbn13: '9781473570801' })], [], [17, 18]);
      const once = vi.spyOn(elsewhere.links, 'linkSameWork').mockResolvedValue('linked_elsewhere');

      await expect(elsewhere.linker.linkNewBooks(17, [7001])).resolves.toMatchObject({ linked: 0, linkedElsewhere: 1 });
      expect(once).toHaveBeenCalledTimes(1);
    });
  });
});
