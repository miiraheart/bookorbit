import { Logger } from '@nestjs/common';

import type { BookDockMetadata } from '@bookorbit/types';

import type { BookRequestRow } from '../../../db/schema';
import { mergeBookDockMetadata } from '../../book-dock/book-dock-finalize.service';
import { BookLinkService } from '../../book-link/book-link.service';
import { emptyReadAlongPairsStore, type ReadAlongPairsStore } from '../../read-aloud-pairs/read-aloud-pairs-store';
import type { WorkBookRow, WorkMatchRepository, WorkVisibility } from '../../work-match/work-match.repository';
import { workKeys } from '../../work-match/work-match-keys';
import { WorkMatchService } from '../../work-match/work-match.service';
import { UploadValidatorService } from '../../upload/upload-validator.service';
import { RequestCompanionService } from './request-companion.service';
import { requestImportIdentity } from './request-import-identity';
import { RequestImportPairingService } from './request-import-pairing.service';

/** Request 109 as it was made from the Requests page: no target book, headed for Audiobooks - English. */
const HARPMAN_REQUEST = {
  id: 109,
  userId: 1,
  mediaKind: 'audiobook',
  title: 'I Who Have Never Known Men',
  authors: ['Jacqueline Harpman', 'Ros Schwartz', 'Sophie Mackintosh'],
  isbn10: '',
  isbn13: '9781473570801',
  providerKey: 'amazon',
  providerId: 'B09QJ8L8FF',
  metadataSources: [],
  sourceBookId: null,
} as unknown as BookRequestRow;

/** The ebook already in the English library. */
const EBOOK_2588: WorkBookRow = {
  bookId: 2588,
  libraryId: 16,
  title: 'I Who Have Never Known Men',
  authors: ['Jacqueline Harpman'],
  subtitle: null,
  language: 'en',
  abridged: false,
  isbn10: null,
  isbn13: '9781473570801',
  providerIds: [{ provider: 'goodreads', id: '43208413' }],
  formats: ['epub', 'kepub', 'pdf'],
  linkGroupId: null,
};

/** The audiobook the import became, as the unattended lookup first filed it. */
const AUDIOBOOK_6618: WorkBookRow = {
  bookId: 6618,
  libraryId: 14,
  title: 'I Who Have Never Known Men',
  authors: ['TRN Harpman'],
  subtitle: null,
  language: 'en',
  abridged: false,
  isbn10: null,
  isbn13: '9781945492624',
  providerIds: [{ provider: 'google', id: 'KNpezwEACAAJ' }],
  formats: ['m4b'],
  linkGroupId: null,
};

const REQUESTER = { id: 1, isSuperuser: false, contentFilters: { includeTagIds: [], excludeTagIds: [], includeGenreIds: [], excludeGenreIds: [] } };

function visibleTo(visibility: WorkVisibility, row: WorkBookRow): boolean {
  return visibility === null || visibility.libraryIds === null || visibility.libraryIds.includes(row.libraryId);
}

/** The real matcher and the real link service over a faked shelf, so what is linked is what the matcher would say. */
function setup(
  shelf: WorkBookRow[],
  options: {
    libraryIds?: number[];
    linkMemberships?: { bookId: number; groupId: number; leadBookId: number | null }[];
    findRequest?: (id: number) => Promise<{ request: BookRequestRow } | undefined>;
  } = {},
) {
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
    findMemberships: vi.fn((ids: number[]) => Promise.resolve((options.linkMemberships ?? []).filter((row) => ids.includes(row.bookId)))),
    findMemberIds: vi.fn((groupIds: number[]) =>
      Promise.resolve((options.linkMemberships ?? []).filter((row) => groupIds.includes(row.groupId)).map((row) => row.bookId)),
    ),
    findBookLibraries: vi.fn().mockResolvedValue([]),
    createGroup: vi.fn().mockResolvedValue(40),
    addMembers: vi.fn().mockResolvedValue(undefined),
  };
  const links = new BookLinkService(linkRepo as never, {} as never, { emitBookLinksChanged: vi.fn() } as never, { notifyChanged: vi.fn() } as never);
  const store: ReadAlongPairsStore = emptyReadAlongPairsStore();
  const readAlongPairs = { update: vi.fn((apply: (current: ReadAlongPairsStore) => unknown) => Promise.resolve(apply(store))) };
  const auth = { findActingUser: vi.fn().mockResolvedValue(REQUESTER) };
  const libraries = { findAccessibleLibraryIds: vi.fn().mockResolvedValue(options.libraryIds ?? [13, 14, 15, 16]) };
  const works = new WorkMatchService(repo as unknown as WorkMatchRepository);
  const requests = { updateIf: vi.fn().mockResolvedValue({ id: 1 }), findById: vi.fn(options.findRequest ?? (() => Promise.resolve(undefined))) };
  const service = new RequestImportPairingService(auth as never, libraries as never, works, links, readAlongPairs as never, requests as never);
  return { service, repo, linkRepo, links, store, readAlongPairs, auth, requests };
}

beforeEach(() => {
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});

afterEach(() => vi.restoreAllMocks());

describe('RequestImportPairingService', () => {
  it('links the Harpman audiobook to ebook 2588 in the English library by the request ISBN, whatever the lookup filed', async () => {
    const { service, linkRepo, readAlongPairs } = setup([EBOOK_2588, AUDIOBOOK_6618]);

    await expect(service.pairImported(HARPMAN_REQUEST, 6618)).resolves.toEqual({ kind: 'linked', bookId: 2588 });

    expect(linkRepo.createGroup).toHaveBeenCalledWith({}, 2588, 1);
    expect(linkRepo.addMembers).toHaveBeenCalledWith({}, 40, [2588, 6618], 1);
    expect(readAlongPairs.update).not.toHaveBeenCalled();
  });

  it('does not link an English audiobook to the French ebook it was asked for from, only puts it forward', async () => {
    const frenchEbook = { ...EBOOK_2588, language: 'fr' };
    const request = { ...HARPMAN_REQUEST, language: 'fr' } as BookRequestRow;
    const { service, linkRepo, store } = setup([frenchEbook, AUDIOBOOK_6618]);

    await expect(service.pairImported(request, 6618)).resolves.toEqual({ kind: 'suggested', bookIds: [2588] });

    expect(linkRepo.transaction).not.toHaveBeenCalled();
    expect(store.suggested).toEqual({ '6618': [2588] });
  });

  it('reads and writes only the audiobook it puts an ebook forward for', async () => {
    const { service, readAlongPairs } = setup([{ ...EBOOK_2588, language: 'fr' }, AUDIOBOOK_6618]);
    await service.pairImported({ ...HARPMAN_REQUEST, language: 'fr' } as BookRequestRow, 6618);
    expect(readAlongPairs.update).toHaveBeenCalledWith(expect.any(Function), null, [6618]);
  });

  it.each([
    ['abridged', 'I Who Have Never Known Men (Abridged)'],
    ['only one part', 'I Who Have Never Known Men (Part 1 of 2)'],
  ])('does not link an import that is %s to the full ebook by the request ISBN, only puts it forward', async (_case, title) => {
    const { service, linkRepo } = setup([EBOOK_2588, { ...AUDIOBOOK_6618, title }]);

    await expect(service.pairImported(HARPMAN_REQUEST, 6618)).resolves.toEqual({ kind: 'suggested', bookIds: [2588] });
    expect(linkRepo.transaction).not.toHaveBeenCalled();
  });

  it('does not link on the request ISBN alone when the imported file does not say its language and the request names no book', async () => {
    const { service, linkRepo } = setup([EBOOK_2588, { ...AUDIOBOOK_6618, language: 'und' }]);

    await expect(service.pairImported({ ...HARPMAN_REQUEST, language: 'en' } as BookRequestRow, 6618)).resolves.toEqual({
      kind: 'suggested',
      bookIds: [2588],
    });
    expect(linkRepo.transaction).not.toHaveBeenCalled();
  });

  it('only puts forward the ebook of another title that shares the request ISBN, though both state English, and links the one of the same title', async () => {
    const darkening: WorkBookRow = {
      ...EBOOK_2588,
      bookId: 2606,
      title: 'The Darkening',
      authors: ['Sunya Mara'],
      isbn13: '9781529355529',
      providerIds: [],
    };
    const imported: WorkBookRow = {
      ...AUDIOBOOK_6618,
      bookId: 2499,
      title: 'The Lightstruck',
      authors: ['Sunya Mara'],
      language: 'English',
      isbn13: null,
      providerIds: [],
    };
    const request = {
      ...HARPMAN_REQUEST,
      title: 'The Lightstruck',
      authors: ['Sunya Mara'],
      isbn13: '9781529355529',
      providerKey: null,
      providerId: null,
    } as unknown as BookRequestRow;

    const wrong = setup([darkening, imported]);
    await expect(wrong.service.pairImported(request, 2499)).resolves.toEqual({ kind: 'suggested', bookIds: [2606] });
    expect(wrong.linkRepo.transaction).not.toHaveBeenCalled();

    const right = setup([{ ...darkening, title: 'The Lightstruck' }, imported]);
    await expect(right.service.pairImported(request, 2499)).resolves.toEqual({ kind: 'linked', bookId: 2606 });
  });

  describe('an audiobook asked for from the page of an ebook in the Requests library, filed as a book of its own', () => {
    /** The ebook she pressed Get audiobook on: library 19 takes ebooks only, so the import cannot join it. */
    const pageEbook: WorkBookRow = { ...EBOOK_2588, bookId: 501, libraryId: 19 };
    /** The import, which carries its own edition's ISBN, not the ebook's. */
    const imported: WorkBookRow = { ...AUDIOBOOK_6618, bookId: 900, authors: ['Jacqueline Harpman'], providerIds: [] };
    const fromPage = { ...HARPMAN_REQUEST, sourceBookId: 501, targetBookId: null, providerKey: null, providerId: null } as unknown as BookRequestRow;

    it.each([
      ['both in English', 'en', 'en'],
      ['the ebook in English and the import silent', 'en', null],
      ['both silent', 'eee', 'und'],
      ['the ebook silent and the import in English', null, 'en'],
    ])('links it to that ebook with %s', async (_case, ebookLanguage, importLanguage) => {
      const { service, linkRepo } = setup(
        [
          { ...pageEbook, language: ebookLanguage },
          { ...imported, language: importLanguage },
        ],
        {
          libraryIds: [14, 19],
        },
      );

      await expect(service.pairImported(fromPage, 900)).resolves.toEqual({ kind: 'linked', bookId: 501 });
      expect(linkRepo.addMembers).toHaveBeenCalledWith({}, 40, [501, 900], 1);
    });

    it('links it even when neither ISBN nor title ties the two, since she named the ebook', async () => {
      const renamed = { ...pageEbook, isbn13: null, title: 'Je qui n’ai pas connu les hommes', language: null };
      const { service } = setup([renamed, { ...imported, isbn13: '9781945492624' }], { libraryIds: [14, 19] });

      await expect(service.pairImported({ ...fromPage, isbn13: null } as BookRequestRow, 900)).resolves.toEqual({ kind: 'linked', bookId: 501 });
    });

    it('only suggests it when the ebook is French and the import English, and says on the request it is another language', async () => {
      const { service, linkRepo, store, requests } = setup([{ ...pageEbook, language: 'fr' }, imported], { libraryIds: [14, 19] });

      await expect(service.pairImported(fromPage, 900)).resolves.toEqual({ kind: 'suggested', bookIds: [501] });
      expect(linkRepo.transaction).not.toHaveBeenCalled();
      expect(store.suggested).toEqual({ '900': [501] });
      expect(requests.updateIf).toHaveBeenCalledExactlyOnceWith(109, ['available'], {
        statusReason: 'Not linked to "I Who Have Never Known Men": it is in another language',
        failureCode: 'NOT_LINKED_LANGUAGE',
        failureMeta: { bookId: 501, title: 'I Who Have Never Known Men' },
      });
    });

    it.each([
      ['its release says abridged', { releaseTitle: 'Jacqueline Harpman - I Who Have Never Known Men (Abridged) [2019] 64kbps' }],
      ['its tags say abridged', { embedded: { title: 'I Who Have Never Known Men', abridged: true } }],
      ['its tags name one part', { embedded: { title: 'I Who Have Never Known Men, Part One' } }],
    ])('only suggests the plain ebook when %s, though it was filed under the ebook title, and says it is another edition', async (_case, file) => {
      const { service, linkRepo, requests } = setup([pageEbook, imported], { libraryIds: [14, 19] });

      await expect(service.pairImported(fromPage, 900, file)).resolves.toEqual({ kind: 'suggested', bookIds: [501] });
      expect(linkRepo.transaction).not.toHaveBeenCalled();
      expect(requests.updateIf).toHaveBeenCalledWith(109, ['available'], expect.objectContaining({ failureCode: 'NOT_LINKED_EDITION' }));
    });

    it('still links it when its release and tags only say unabridged', async () => {
      const { service } = setup([pageEbook, imported], { libraryIds: [14, 19] });
      const file = {
        embedded: { title: 'I Who Have Never Known Men (Unabridged)' },
        releaseTitle: 'Jacqueline Harpman - I Who Have Never Known Men [2019] Unabridged 128kbps m4b',
      };

      await expect(service.pairImported(fromPage, 900, file)).resolves.toEqual({ kind: 'linked', bookId: 501 });
    });

    it('does not reach an ebook the requester cannot see, and says so on the request without naming it', async () => {
      const { service, linkRepo, requests } = setup([pageEbook, imported], { libraryIds: [14] });

      await expect(service.pairImported(fromPage, 900)).resolves.toEqual({ kind: 'none' });
      expect(linkRepo.transaction).not.toHaveBeenCalled();
      expect(requests.updateIf).toHaveBeenCalledExactlyOnceWith(109, ['available'], {
        statusReason: 'Not linked to the book it named: that book is gone or hidden from the requester',
        failureCode: 'NOT_LINKED_UNAVAILABLE',
        failureMeta: null,
      });
    });

    it('records nothing once it is linked, nor when it was filed into the very book it named', async () => {
      const { service, requests } = setup([pageEbook, imported], { libraryIds: [14, 19] });

      await expect(service.pairImported(fromPage, 900)).resolves.toEqual({ kind: 'linked', bookId: 501 });
      await expect(service.pairImported(fromPage, 501)).resolves.toEqual({ kind: 'none' });
      expect(requests.updateIf).not.toHaveBeenCalled();
    });

    it('says the link group is full when the ebook cannot take another member', async () => {
      const { service, links, requests } = setup([pageEbook, imported], { libraryIds: [14, 19] });
      vi.spyOn(links, 'linkSameWork').mockResolvedValue('group_full');

      await expect(service.pairImported(fromPage, 900)).resolves.toEqual({ kind: 'group_full', bookId: 501 });
      expect(requests.updateIf).toHaveBeenCalledWith(109, ['available'], expect.objectContaining({ failureCode: 'NOT_LINKED_GROUP_FULL' }));
    });

    it('links to the page book once a join that fell through clears the target, as a held import filed later still names it', async () => {
      const { service } = setup(
        [
          { ...pageEbook, language: null },
          { ...imported, language: null },
        ],
        { libraryIds: [14, 19] },
      );

      await expect(service.pairImported({ ...fromPage, sourceBookId: 501, targetBookId: null } as BookRequestRow, 900)).resolves.toEqual({
        kind: 'linked',
        bookId: 501,
      });
    });

    it('never names a book the request was only told to land beside, such as a copy the server matched', async () => {
      const { service } = setup(
        [
          { ...pageEbook, language: null },
          { ...imported, language: null },
        ],
        { libraryIds: [14, 19] },
      );

      await expect(service.pairImported({ ...fromPage, sourceBookId: null, targetBookId: 501 } as BookRequestRow, 900)).resolves.toEqual({
        kind: 'suggested',
        bookIds: [501],
      });
    });
  });

  it('looks under the requester view: their libraries and their content filters', async () => {
    const { service, repo } = setup([EBOOK_2588, AUDIOBOOK_6618]);

    await service.pairImported(HARPMAN_REQUEST, 6618);

    expect(repo.findCandidates).toHaveBeenCalledWith(expect.anything(), {
      libraryIds: [13, 14, 15, 16],
      contentFilters: REQUESTER.contentFilters,
    });
  });

  it('links the lowest id when several ebooks share the ISBN', async () => {
    const { service, linkRepo } = setup([{ ...EBOOK_2588, bookId: 5281, libraryId: 15 }, EBOOK_2588, AUDIOBOOK_6618]);

    await expect(service.pairImported(HARPMAN_REQUEST, 6618)).resolves.toEqual({ kind: 'linked', bookId: 2588 });
    expect(linkRepo.addMembers).toHaveBeenCalledOnce();
  });

  it('only puts a title and surname match forward on the read-along page, and links nothing', async () => {
    const ebook = { ...EBOOK_2588, authors: ['J. Harpman'], isbn13: '9780000000002', providerIds: [] };
    const request = { ...HARPMAN_REQUEST, isbn13: null, providerKey: null, providerId: null } as unknown as BookRequestRow;
    const { service, linkRepo, store } = setup([ebook, { ...AUDIOBOOK_6618, isbn13: null, providerIds: [] }]);

    await expect(service.pairImported(request, 6618)).resolves.toEqual({ kind: 'suggested', bookIds: [2588] });

    expect(linkRepo.transaction).not.toHaveBeenCalled();
    expect(store.suggested).toEqual({ '6618': [2588] });
  });

  it('does not link again a book already linked to its ebook', async () => {
    const { service, linkRepo } = setup(
      [
        { ...EBOOK_2588, linkGroupId: 270 },
        { ...AUDIOBOOK_6618, linkGroupId: 270 },
      ],
      {
        linkMemberships: [
          { bookId: 2588, groupId: 270, leadBookId: 2588 },
          { bookId: 6618, groupId: 270, leadBookId: 2588 },
        ],
      },
    );

    await expect(service.pairImported(HARPMAN_REQUEST, 6618)).resolves.toEqual({ kind: 'already_linked', bookId: 2588 });
    expect(linkRepo.addMembers).not.toHaveBeenCalled();
    expect(linkRepo.createGroup).not.toHaveBeenCalled();
  });

  it('does nothing when the requester cannot open the library the ebook is in', async () => {
    const { service, linkRepo, readAlongPairs } = setup([EBOOK_2588, AUDIOBOOK_6618], { libraryIds: [13, 14] });

    await expect(service.pairImported(HARPMAN_REQUEST, 6618)).resolves.toEqual({ kind: 'none' });
    expect(linkRepo.transaction).not.toHaveBeenCalled();
    expect(readAlongPairs.update).not.toHaveBeenCalled();
  });

  it('does nothing for a requester who may no longer act', async () => {
    const { service, auth, repo } = setup([EBOOK_2588, AUDIOBOOK_6618]);
    auth.findActingUser.mockResolvedValue(null);

    await expect(service.pairImported(HARPMAN_REQUEST, 6618)).resolves.toEqual({ kind: 'skipped' });
    expect(repo.findCandidates).not.toHaveBeenCalled();
  });

  it('links an ebook import to the audiobook already on the shelf, led by the audiobook', async () => {
    const audiobook = { ...AUDIOBOOK_6618, authors: ['Jacqueline Harpman'], isbn13: '9781473570801' };
    const newEbook = { ...EBOOK_2588, bookId: 7001 };
    const request = { ...HARPMAN_REQUEST, id: 110, mediaKind: 'ebook' } as unknown as BookRequestRow;
    const { service, linkRepo } = setup([audiobook, newEbook]);

    await expect(service.pairImported(request, 7001)).resolves.toEqual({ kind: 'linked', bookId: 6618 });
    expect(linkRepo.addMembers).toHaveBeenCalledWith({}, 40, [6618, 7001], 1);
  });

  it('keys an ebook import suggestion under the audiobook on the shelf', async () => {
    const audiobook = { ...AUDIOBOOK_6618, authors: ['J. Harpman'], isbn13: null, providerIds: [] };
    const newEbook = { ...EBOOK_2588, bookId: 7001, isbn13: null, providerIds: [] };
    const request = {
      ...HARPMAN_REQUEST,
      id: 110,
      mediaKind: 'ebook',
      isbn13: null,
      providerKey: null,
      providerId: null,
    } as unknown as BookRequestRow;
    const { service, store } = setup([audiobook, newEbook]);

    await expect(service.pairImported(request, 7001)).resolves.toEqual({ kind: 'suggested', bookIds: [6618] });
    expect(store.suggested).toEqual({ '6618': [7001] });
  });

  it('reports a failure instead of throwing, so the import stands, and says so on a request that named a book', async () => {
    const { service, repo, linkRepo, requests } = setup([EBOOK_2588, AUDIOBOOK_6618]);
    repo.findCandidates.mockRejectedValue(new Error('db down'));

    await expect(service.pairImported(HARPMAN_REQUEST, 6618)).resolves.toEqual({ kind: 'failed' });
    expect(linkRepo.transaction).not.toHaveBeenCalled();
    expect(requests.updateIf).not.toHaveBeenCalled();

    await expect(service.pairImported({ ...HARPMAN_REQUEST, sourceBookId: 2588 } as BookRequestRow, 6618)).resolves.toEqual({ kind: 'failed' });
    expect(requests.updateIf).toHaveBeenCalledWith(109, ['available'], expect.objectContaining({ failureCode: 'NOT_LINKED_FAILED' }));
  });
});

describe('a pair owned in neither format, asked for into two libraries', () => {
  /** What the ebook half became in Requests (19): the file's own tags, in English. */
  const EBOOK_9101: WorkBookRow = {
    bookId: 9101,
    libraryId: 19,
    title: 'The Midnight Library',
    subtitle: null,
    authors: ['Matt Haig'],
    language: 'en',
    abridged: false,
    isbn10: null,
    isbn13: '9780525559474',
    providerIds: [],
    formats: ['epub'],
    linkGroupId: null,
  };
  /** What the audiobook half became in Audiobooks - English (14): another ISBN, and no language in its tags. */
  const AUDIOBOOK_9102: WorkBookRow = {
    ...EBOOK_9101,
    bookId: 9102,
    libraryId: 14,
    language: null,
    isbn13: '9780593294598',
    formats: ['m4b'],
  };

  function halves() {
    const base = {
      userId: 1,
      title: 'The Midnight Library',
      subtitle: null,
      authors: ['Matt Haig'],
      isbn10: null,
      isbn13: null,
      providerKey: null,
      providerId: null,
      metadataSources: [],
      language: null,
      targetBookId: null,
      sourceBookId: null,
    };
    const rows = new Map<number, BookRequestRow>([
      [201, { ...base, id: 201, mediaKind: 'ebook', status: 'importing', companionRequestId: 202, targetLibraryId: 19 } as unknown as BookRequestRow],
      [
        202,
        {
          ...base,
          id: 202,
          mediaKind: 'audiobook',
          status: 'downloading',
          companionRequestId: 201,
          targetLibraryId: 14,
        } as unknown as BookRequestRow,
      ],
    ]);
    const requests = {
      findById: vi.fn((id: number) => Promise.resolve(rows.has(id) ? { request: rows.get(id) } : undefined)),
      findBookMediaKinds: vi.fn((bookId: number) => Promise.resolve(new Set(bookId === 9101 ? ['ebook'] : ['audiobook']))),
      findBookPlacement: vi.fn().mockResolvedValue({
        bookId: 9101,
        libraryId: 19,
        libraryFolderId: 21,
        folderPath: '/books/requests/Haig',
        status: 'present',
        organizationMode: 'book_per_folder',
        allowedFormats: ['epub'],
      }),
      updateIf: vi.fn().mockResolvedValue(undefined),
      setTargetBookIfUnset: vi.fn().mockResolvedValue(true),
      setSourceBookIfUnset: vi.fn((id: number, bookId: number) => {
        rows.set(id, { ...rows.get(id)!, sourceBookId: rows.get(id)!.sourceBookId ?? bookId });
        return Promise.resolve(true);
      }),
    };
    const companions = new RequestCompanionService(requests as never, { notifyBookAvailable: vi.fn() } as never, new UploadValidatorService());
    return { rows, requests, companions, findRequest: (id: number) => Promise.resolve(rows.has(id) ? { request: rows.get(id)! } : undefined) };
  }

  it('ends as one link group: the first half to land is named as the source of the second, which is linked to it', async () => {
    const shelf = [EBOOK_9101];
    const { service, linkRepo, store } = setup(shelf, { libraryIds: [14, 19] });
    const { rows, requests, companions } = halves();

    await companions.handOn(rows.get(201)!, 9101);
    await expect(service.pairImported(rows.get(201)!, 9101)).resolves.toEqual({ kind: 'none' });
    expect(requests.setTargetBookIfUnset).not.toHaveBeenCalled();
    expect(rows.get(202)!.sourceBookId).toBe(9101);

    shelf.push(AUDIOBOOK_9102);
    await expect(service.pairImported(rows.get(202)!, 9102)).resolves.toEqual({ kind: 'linked', bookId: 9101 });
    expect(linkRepo.addMembers).toHaveBeenCalledWith({}, 40, [9101, 9102], 1);
    expect(store.suggested).toEqual({});
  });

  it('still ends as one group when the second half was asked for anyway beside a copy of its own, linking that copy too', async () => {
    const heldAudiobook: WorkBookRow = { ...AUDIOBOOK_9102, bookId: 9200, language: 'en' };
    const shelf = [heldAudiobook, EBOOK_9101];
    const { rows, companions, findRequest } = halves();
    rows.set(202, { ...rows.get(202)!, sourceBookId: 9200 });
    const { service, links } = setup(shelf, { libraryIds: [14, 19], findRequest });
    const linkSameWork = vi.spyOn(links, 'linkSameWork');

    rows.set(201, { ...rows.get(201)!, status: 'available', matchedBookId: 9101 } as BookRequestRow);
    await companions.handOn(rows.get(201)!, 9101);
    expect(rows.get(202)!.sourceBookId).toBe(9200);

    shelf.push(AUDIOBOOK_9102);
    await expect(service.pairImported(rows.get(202)!, 9102)).resolves.toEqual({ kind: 'linked', bookId: 9101 });
    expect(linkSameWork.mock.calls.map(([shelfBookId, newBookId]) => [shelfBookId, newBookId])).toEqual([
      [9101, 9102],
      [9102, 9200],
    ]);
  });

  it('would only put the two forward without the source, since the matcher alone is not sure of them', async () => {
    const { service, linkRepo } = setup([EBOOK_9101, AUDIOBOOK_9102], { libraryIds: [14, 19] });
    const { rows } = halves();

    await expect(service.pairImported(rows.get(202)!, 9102)).resolves.toEqual({ kind: 'suggested', bookIds: [9101] });
    expect(linkRepo.addMembers).not.toHaveBeenCalled();
  });
});

describe('a copy asked for anyway beside the book it was held against', () => {
  /** The ebook on the shelf the request was held against, linked to its audiobook. */
  const HELD: WorkBookRow = {
    bookId: 2606,
    libraryId: 16,
    title: 'The Darkening',
    subtitle: null,
    authors: ['Sunya Mara'],
    language: 'en',
    abridged: false,
    isbn10: null,
    isbn13: '9781529355529',
    providerIds: [],
    formats: ['epub'],
    linkGroupId: 600,
  };
  const HELD_AUDIOBOOK: WorkBookRow = { ...HELD, bookId: 2607, libraryId: 14, isbn13: null, formats: ['m4b'] };
  const memberships = [
    { bookId: 2606, groupId: 600, leadBookId: 2606 },
    { bookId: 2607, groupId: 600, leadBookId: 2606 },
  ];
  const asked = (title: string) =>
    ({
      ...HARPMAN_REQUEST,
      id: 300,
      mediaKind: 'ebook',
      title,
      authors: ['Sunya Mara'],
      isbn13: '9781529355529',
      providerKey: null,
      providerId: null,
      sourceBookId: 2606,
    }) as unknown as BookRequestRow;
  const copy = (overrides: Partial<WorkBookRow>): WorkBookRow => ({
    ...HELD,
    bookId: 7100,
    libraryId: 19,
    isbn13: null,
    linkGroupId: null,
    ...overrides,
  });

  it('links it to that book as another edition, into the group that book is in', async () => {
    const { service, linkRepo, requests } = setup([HELD, HELD_AUDIOBOOK, copy({})], { libraryIds: [14, 16, 19], linkMemberships: memberships });

    await expect(service.pairImported(asked('The Darkening'), 7100)).resolves.toMatchObject({ kind: 'linked' });
    expect(linkRepo.addMembers).toHaveBeenCalledWith({}, 600, [7100], 1);
    expect(requests.updateIf).not.toHaveBeenCalled();
  });

  it('never links it under another title, to that book or to the books linked to it, and says why on the request', async () => {
    const { service, linkRepo, requests } = setup([HELD, HELD_AUDIOBOOK, copy({ title: 'The Lightstruck' })], {
      libraryIds: [14, 16, 19],
      linkMemberships: memberships,
    });

    await expect(service.pairImported(asked('The Lightstruck'), 7100)).resolves.not.toMatchObject({ kind: 'linked' });
    expect(linkRepo.transaction).not.toHaveBeenCalled();
    expect(requests.updateIf).toHaveBeenCalledExactlyOnceWith(300, ['available'], {
      statusReason: 'Not linked to "The Darkening": it has another title',
      failureCode: 'NOT_LINKED_TITLE',
      failureMeta: { bookId: 2606, title: 'The Darkening' },
    });
  });

  it('does not link a copy in another language, and says so', async () => {
    const { service, linkRepo, requests } = setup([HELD, copy({ language: 'fr' })], { libraryIds: [16, 19] });

    await expect(service.pairImported(asked('The Darkening'), 7100)).resolves.not.toMatchObject({ kind: 'linked' });
    expect(linkRepo.transaction).not.toHaveBeenCalled();
    expect(requests.updateIf).toHaveBeenCalledWith(300, ['available'], expect.objectContaining({ failureCode: 'NOT_LINKED_LANGUAGE' }));
  });
});

describe('a copy asked for anyway beside a book whose title only begins the same', () => {
  const book = (bookId: number, title: string, authors: string[], libraryId = 16): WorkBookRow => ({
    bookId,
    libraryId,
    title,
    subtitle: null,
    authors,
    language: 'en',
    abridged: false,
    isbn10: null,
    isbn13: null,
    providerIds: [],
    formats: ['epub'],
    linkGroupId: null,
  });
  const asked = (title: string, authors: string[], sourceBookId: number) =>
    ({
      ...HARPMAN_REQUEST,
      id: 301,
      mediaKind: 'ebook',
      title,
      authors,
      isbn13: null,
      providerKey: null,
      providerId: null,
      sourceBookId,
    }) as unknown as BookRequestRow;

  it.each([
    ['Dune by Frank Herbert', 'Dune: House Atreides', ['Brian Herbert', 'Kevin J. Anderson'], 'Dune', ['Frank Herbert']],
    ['Dune with no author', 'Dune: House Atreides', ['Brian Herbert', 'Kevin J. Anderson'], 'Dune', []],
    ['Sapiens by Yuval Noah Harari', 'Sapiens: A Graphic History', ['Yuval Noah Harari', 'David Vandermeulen'], 'Sapiens', ['Yuval Noah Harari']],
  ])(
    'never links %s to %s it was held against, and says on the request it has another title',
    async (_case, heldTitle, heldAuthors, title, authors) => {
      const { service, linkRepo, requests } = setup(
        [book(7300, heldTitle, heldAuthors), book(7301, title, authors.length ? authors : ['Frank Herbert'], 19)],
        {
          libraryIds: [16, 19],
        },
      );

      await expect(service.pairImported(asked(title, authors, 7300), 7301)).resolves.not.toMatchObject({ kind: 'linked' });
      expect(linkRepo.transaction).not.toHaveBeenCalled();
      expect(requests.updateIf).toHaveBeenCalledExactlyOnceWith(301, ['available'], {
        statusReason: `Not linked to "${heldTitle}": it has another title`,
        failureCode: 'NOT_LINKED_TITLE',
        failureMeta: { bookId: 7300, title: heldTitle },
      });
    },
  );

  it('never links Dune typed with no author to a Dune it was held against, and says on the request no author is shared', async () => {
    const { service, linkRepo, requests } = setup([book(7300, 'Dune', ['Frank Herbert']), book(7301, 'Dune', ['Frank Herbert'], 19)], {
      libraryIds: [16, 19],
    });

    await expect(service.pairImported(asked('Dune', [], 7300), 7301)).resolves.not.toMatchObject({ kind: 'linked' });
    expect(linkRepo.transaction).not.toHaveBeenCalled();
    expect(requests.updateIf).toHaveBeenCalledExactlyOnceWith(301, ['available'], {
      statusReason: 'Not linked to "Dune": its author is not one the request names',
      failureCode: 'NOT_LINKED_AUTHOR',
      failureMeta: { bookId: 7300, title: 'Dune' },
    });
  });

  it('still links a true second copy: the same whole title by an author of the same whole name', async () => {
    const { service, linkRepo, requests } = setup([book(7300, 'Dune', ['Herbert, Frank']), book(7301, 'Dune', ['Frank Herbert'], 19)], {
      libraryIds: [16, 19],
    });

    await expect(service.pairImported(asked('Dune', ['Frank Herbert'], 7300), 7301)).resolves.toEqual({ kind: 'linked', bookId: 7300 });
    expect(linkRepo.addMembers).toHaveBeenCalledWith({}, 40, [7300, 7301], 1);
    expect(requests.updateIf).not.toHaveBeenCalled();
  });

  it('links a second copy whose author leaves out an initial the book on the shelf gives', async () => {
    const shelf = [book(7300, 'The Dispossessed', ['Ursula Le Guin']), book(7301, 'The Dispossessed', ['Ursula K. Le Guin'], 19)];
    const { service, linkRepo, requests } = setup(shelf, { libraryIds: [16, 19] });

    await expect(service.pairImported(asked('The Dispossessed', ['Ursula K. Le Guin'], 7300), 7301)).resolves.toEqual({
      kind: 'linked',
      bookId: 7300,
    });
    expect(linkRepo.addMembers).toHaveBeenCalledWith({}, 40, [7300, 7301], 1);
    expect(requests.updateIf).not.toHaveBeenCalled();
  });

  it('still leaves The Dispossessed typed with no author unlinked', async () => {
    const shelf = [book(7300, 'The Dispossessed', ['Ursula Le Guin']), book(7301, 'The Dispossessed', ['Ursula K. Le Guin'], 19)];
    const { service, linkRepo, requests } = setup(shelf, { libraryIds: [16, 19] });

    await expect(service.pairImported(asked('The Dispossessed', [], 7300), 7301)).resolves.not.toMatchObject({ kind: 'linked' });
    expect(linkRepo.transaction).not.toHaveBeenCalled();
    expect(requests.updateIf).toHaveBeenCalledWith(301, ['available'], expect.objectContaining({ failureCode: 'NOT_LINKED_AUTHOR' }));
  });
});

describe('an audiobook asked for from the page of its ebook, which the lookup took for another language', () => {
  /** Request 111, made from the page of ebook 3557: English, no ISBN. */
  const INTERMEZZO_REQUEST = {
    ...HARPMAN_REQUEST,
    id: 111,
    title: 'Intermezzo',
    subtitle: null,
    authors: ['Sally Rooney'],
    isbn10: null,
    isbn13: null,
    language: 'en',
    providerKey: null,
    providerId: null,
    sourceBookId: 3557,
    targetBookId: 3557,
  } as unknown as BookRequestRow;
  const EBOOK_3557: WorkBookRow = {
    ...EBOOK_2588,
    bookId: 3557,
    libraryId: 17,
    title: 'Intermezzo',
    authors: ['Sally Rooney'],
    language: 'en-US',
    isbn13: null,
    providerIds: [],
    formats: ['epub'],
  };
  /** The Portuguese edition the unattended lookup returned for the untagged m4b. */
  const PORTUGUESE_LOOKUP = {
    title: 'Intermezzo',
    authors: ['Sally Rooney'],
    language: 'Portuguese',
    publisher: "Relogio D'Agua Editores",
    isbn13: '9789897835957',
    goodreadsId: '235616795',
    coverUrl: 'https://covers.example/intermezzo-pt.jpg',
  } as BookDockMetadata;

  it('files Intermezzo in English with nothing of the Portuguese edition, and links it to ebook 3557', async () => {
    const identity = requestImportIdentity(INTERMEZZO_REQUEST, null, PORTUGUESE_LOOKUP, {
      isbn13: null,
      isbn10: null,
      authors: ['Sally Rooney'],
      language: 'en-US',
    });
    const filed = mergeBookDockMetadata(null, mergeBookDockMetadata(PORTUGUESE_LOOKUP, identity, null), null) ?? {};

    expect(filed).toMatchObject({
      title: 'Intermezzo',
      authors: ['Sally Rooney'],
      language: 'en',
      isbn13: null,
      publisher: null,
      goodreadsId: null,
      coverUrl: null,
    });
    const audiobook: WorkBookRow = {
      bookId: 6619,
      libraryId: 14,
      title: filed.title ?? null,
      subtitle: filed.subtitle ?? null,
      authors: filed.authors ?? [],
      language: filed.language ?? null,
      abridged: filed.abridged ?? false,
      isbn10: filed.isbn10 ?? null,
      isbn13: filed.isbn13 ?? null,
      providerIds: filed.goodreadsId ? [{ provider: 'goodreads', id: filed.goodreadsId }] : [],
      formats: ['m4b'],
      linkGroupId: null,
    };
    const { service, linkRepo, requests } = setup([EBOOK_3557, audiobook], { libraryIds: [14, 17] });

    await expect(service.pairImported(INTERMEZZO_REQUEST, 6619)).resolves.toEqual({ kind: 'linked', bookId: 3557 });
    expect(linkRepo.addMembers).toHaveBeenCalledWith({}, 40, [3557, 6619], 1);
    expect(requests.updateIf).not.toHaveBeenCalled();
  });
});

describe('an audiobook in four mp3 parts asked for from the page of its ebook', () => {
  /** Request 112, made from the page of ebook 5241, grabbed from MyAnonamouse as four mp3 files. */
  const QUAKE_REQUEST = {
    ...HARPMAN_REQUEST,
    id: 112,
    title: 'After the Quake',
    subtitle: null,
    authors: ['Haruki Murakami'],
    isbn10: null,
    isbn13: null,
    language: 'en',
    providerKey: null,
    providerId: null,
    sourceBookId: 5241,
    targetBookId: null,
  } as unknown as BookRequestRow;
  const EBOOK_5241: WorkBookRow = {
    ...EBOOK_2588,
    bookId: 5241,
    libraryId: 17,
    title: 'After the Quake: Stories',
    authors: ['Haruki Murakami'],
    language: 'en',
    isbn13: null,
    providerIds: [],
    formats: ['epub'],
  };
  const RELEASE = 'Haruki Murakami - After The Quake (read by Rupert Degas) [mp3]';
  /** What the first of the four files says of itself: no album tag, so its own track title. */
  const FIRST_TRACK = { title: 'After The Quake - Part 01', authors: ['Haruki Murakami'], durationSeconds: 3897 } as BookDockMetadata;

  function filedAs(embedded: BookDockMetadata): WorkBookRow {
    const identity = requestImportIdentity(QUAKE_REQUEST, embedded, null, {
      isbn13: null,
      isbn10: null,
      authors: ['Haruki Murakami'],
      language: 'en',
    });
    const filed = mergeBookDockMetadata(embedded, identity, null) ?? {};
    return {
      bookId: 6620,
      libraryId: 14,
      title: filed.title ?? null,
      subtitle: filed.subtitle ?? null,
      authors: filed.authors ?? [],
      language: filed.language ?? null,
      abridged: filed.abridged ?? false,
      isbn10: null,
      isbn13: null,
      providerIds: [],
      formats: ['mp3'],
      linkGroupId: null,
    };
  }

  it('files it as After the Quake and links it to ebook 5241, since a track numbered Part 01 is no volume of the work', async () => {
    const audiobook = filedAs(FIRST_TRACK);
    expect(audiobook).toMatchObject({ title: 'After the Quake', language: 'en' });
    const { service, linkRepo, requests } = setup([EBOOK_5241, audiobook], { libraryIds: [14, 17] });

    await expect(service.pairImported(QUAKE_REQUEST, 6620, { embedded: FIRST_TRACK, releaseTitle: RELEASE, fileCount: 4 })).resolves.toEqual({
      kind: 'linked',
      bookId: 5241,
    });
    expect(linkRepo.addMembers).toHaveBeenCalledWith({}, 40, [5241, 6620], 1);
    expect(requests.updateIf).not.toHaveBeenCalled();
  });

  it.each([
    [
      'a single file whose tags say it is part one of two',
      { embedded: { title: 'After the Quake, Part 1 of 2' }, releaseTitle: RELEASE, fileCount: 1 },
    ],
    ['a single file whose tags say Part 01', { embedded: FIRST_TRACK, releaseTitle: RELEASE, fileCount: 1 }],
    [
      'four files whose release is only the first of two parts',
      { embedded: FIRST_TRACK, releaseTitle: 'Haruki Murakami - After The Quake, Part 1 of 2 (read by Rupert Degas) [mp3]', fileCount: 4 },
    ],
    ['four files tagged as the second part', { embedded: { title: 'After the Quake, Part 2' }, releaseTitle: RELEASE, fileCount: 4 }],
  ])('still only suggests the ebook for %s, and says it is another edition', async (_case, file) => {
    const { service, linkRepo, requests } = setup([EBOOK_5241, filedAs(FIRST_TRACK)], { libraryIds: [14, 17] });

    await expect(service.pairImported(QUAKE_REQUEST, 6620, file)).resolves.toEqual({ kind: 'suggested', bookIds: [5241] });
    expect(linkRepo.transaction).not.toHaveBeenCalled();
    expect(requests.updateIf).toHaveBeenCalledWith(112, ['available'], expect.objectContaining({ failureCode: 'NOT_LINKED_EDITION' }));
  });
});

describe('a French book asked for in both formats with no book to be made from', () => {
  const FRENCH_LOOKUP = {
    title: 'Ève de ses décombres',
    authors: ['Ananda Devi'],
    language: 'French',
    isbn13: '9782070448951',
    publisher: 'Gallimard',
    coverUrl: 'https://covers.example/eve.jpg',
  } as BookDockMetadata;
  const ENGLISH_LOOKUP = {
    ...FRENCH_LOOKUP,
    title: 'Eve Out of Her Ruins',
    language: 'English',
    isbn13: '9781911508267',
    publisher: 'CB Editions',
  } as BookDockMetadata;
  const FRENCH_TAGS = { title: 'Ève de ses décombres', authors: ['Ananda Devi'], language: 'fr' } as BookDockMetadata;
  const UNTAGGED = { durationSeconds: 5 } as BookDockMetadata;

  function halves(language: string) {
    const base = {
      userId: 1,
      title: 'Ève de ses décombres',
      subtitle: null,
      authors: ['Ananda Devi'],
      isbn10: null,
      isbn13: null,
      providerKey: null,
      providerId: null,
      metadataSources: [],
      language,
      targetBookId: null,
      sourceBookId: null,
    };
    const rows = new Map<number, BookRequestRow>([
      [401, { ...base, id: 401, mediaKind: 'ebook', status: 'available', companionRequestId: 402, targetLibraryId: 19 } as unknown as BookRequestRow],
      [
        402,
        { ...base, id: 402, mediaKind: 'audiobook', status: 'importing', companionRequestId: 401, targetLibraryId: 14 } as unknown as BookRequestRow,
      ],
    ]);
    const requests = {
      findById: vi.fn((id: number) => Promise.resolve(rows.has(id) ? { request: rows.get(id) } : undefined)),
      findBookMediaKinds: vi.fn((bookId: number) => Promise.resolve(new Set(bookId === 9301 ? ['ebook'] : ['audiobook']))),
      findBookPlacement: vi.fn().mockResolvedValue({
        bookId: 9301,
        libraryId: 19,
        libraryFolderId: 21,
        folderPath: '/books/requests/Devi',
        status: 'present',
        organizationMode: 'book_per_folder',
        allowedFormats: ['epub'],
      }),
      updateIf: vi.fn().mockResolvedValue(undefined),
      setTargetBookIfUnset: vi.fn().mockResolvedValue(true),
      setSourceBookIfUnset: vi.fn((id: number, bookId: number) => {
        rows.set(id, { ...rows.get(id)!, sourceBookId: rows.get(id)!.sourceBookId ?? bookId });
        return Promise.resolve(true);
      }),
    };
    const companions = new RequestCompanionService(requests as never, { notifyBookAvailable: vi.fn() } as never, new UploadValidatorService());
    return { rows, companions };
  }

  /** A book as the Book Dock files it: the file's tags, then the lookup, then the request's identity. */
  function filedBook(bookId: number, libraryId: number, format: string, embedded: BookDockMetadata | null, filed: BookDockMetadata): WorkBookRow {
    const metadata = mergeBookDockMetadata(embedded, filed, null) ?? {};
    return {
      bookId,
      libraryId,
      title: metadata.title ?? null,
      subtitle: metadata.subtitle ?? null,
      authors: metadata.authors ?? [],
      language: metadata.language ?? null,
      abridged: metadata.abridged ?? false,
      isbn10: metadata.isbn10 ?? null,
      isbn13: metadata.isbn13 ?? null,
      providerIds: [],
      formats: [format],
      linkGroupId: null,
    };
  }

  it.each([
    ['tagged French, the audiobook untagged with no lookup', 'fr', FRENCH_TAGS, FRENCH_LOOKUP, UNTAGGED, null],
    ['tagged French, the audiobook untagged with the English translation looked up', 'fr', FRENCH_TAGS, FRENCH_LOOKUP, UNTAGGED, ENGLISH_LOOKUP],
    ['untagged with the French record looked up, asked for from an English interface', 'en', null, FRENCH_LOOKUP, FRENCH_TAGS, null],
  ])('files both halves in French and links them when the ebook is %s', async (_case, language, ebookTags, ebookLookup, audioTags, audioLookup) => {
    const { rows, companions } = halves(language);
    const ebookIdentity = requestImportIdentity(rows.get(401)!, ebookTags, ebookLookup, null);
    const ebook = filedBook(9301, 19, 'epub', ebookTags, mergeBookDockMetadata(ebookLookup, ebookIdentity, null) ?? {});
    const shelf = [ebook];
    const { service, linkRepo, requests } = setup(shelf, { libraryIds: [14, 19] });

    await companions.handOn(rows.get(401)!, 9301);
    expect(rows.get(402)!.sourceBookId).toBe(9301);
    const source = { isbn13: ebook.isbn13, isbn10: ebook.isbn10, authors: ebook.authors, language: ebook.language };
    const audioIdentity = requestImportIdentity(rows.get(402)!, audioTags, audioLookup, source);
    const audiobook = filedBook(9302, 14, 'm4b', audioTags, mergeBookDockMetadata(audioLookup, audioIdentity, null) ?? {});
    shelf.push(audiobook);

    expect([ebook.language, audiobook.language].map((value) => workKeys({ language: value }).languages)).toEqual([new Set(['fr']), new Set(['fr'])]);
    expect(audiobook.isbn13).not.toBe('9781911508267');
    await expect(service.pairImported(rows.get(402)!, 9302)).resolves.toEqual({ kind: 'linked', bookId: 9301 });
    expect(linkRepo.addMembers).toHaveBeenCalledWith({}, 40, [9301, 9302], 1);
    expect(requests.updateIf).not.toHaveBeenCalled();
  });
});
