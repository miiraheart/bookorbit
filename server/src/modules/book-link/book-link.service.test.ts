import { ForbiddenException, Logger, NotFoundException } from '@nestjs/common';
import { BOOK_LINK_MAX_MEMBERS, LINK_GROUP_NOT_EDITABLE_ERROR_CODE, Permission } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { Test } from '@nestjs/testing';

import { BookService } from '../book/book.service';
import { ScanGateway } from '../scanner/scan.gateway';
import { ReadingAttemptEventsService } from '../user-book-status/reading-attempt-events.service';
import { BookLinkRepository } from './book-link.repository';
import { BookLinkService } from './book-link.service';

const USER = { id: 7, isSuperuser: true, permissions: [] } as unknown as RequestUser;

async function makeService() {
  const repository = {
    transaction: vi.fn(async (work: (tx: unknown) => Promise<unknown>) => work({})),
    findMemberships: vi.fn().mockResolvedValue([]),
    findMemberIds: vi.fn().mockResolvedValue([]),
    findBookLibraries: vi.fn().mockResolvedValue([]),
    createGroup: vi.fn().mockResolvedValue(40),
    absorbGroups: vi.fn().mockResolvedValue(undefined),
    addMembers: vi.fn().mockResolvedValue(undefined),
    setLead: vi.fn().mockResolvedValue(undefined),
    removeMember: vi.fn().mockResolvedValue(undefined),
    deleteGroup: vi.fn().mockResolvedValue(undefined),
  };
  const bookService = {
    verifyBookAccess: vi.fn().mockResolvedValue(undefined),
    findLinkGroupMembers: vi.fn().mockResolvedValue([]),
  };
  const gateway = { emitBookLinksChanged: vi.fn() };
  const readingAttemptEvents = { notifyChanged: vi.fn() };
  const module = await Test.createTestingModule({
    providers: [
      BookLinkService,
      { provide: BookLinkRepository, useValue: repository },
      { provide: BookService, useValue: bookService },
      { provide: ScanGateway, useValue: gateway },
      { provide: ReadingAttemptEventsService, useValue: readingAttemptEvents },
    ],
  }).compile();
  const service = module.get(BookLinkService);
  return { service, repository, bookService, gateway, readingAttemptEvents };
}

beforeEach(() => {
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});

describe('BookLinkService change events', () => {
  it('tells each library room only about the members kept in that library', async () => {
    const { service, repository, gateway } = await makeService();
    repository.findMemberships.mockResolvedValue([{ bookId: 1, groupId: 40, leadBookId: 1 }]);
    repository.findMemberIds.mockResolvedValue([1, 2, 3]);
    repository.findBookLibraries.mockResolvedValue([
      { bookId: 1, libraryId: 10 },
      { bookId: 2, libraryId: 20 },
      { bookId: 3, libraryId: 20 },
    ]);

    await service.unlink(1, USER);

    expect(repository.findBookLibraries).toHaveBeenCalledWith([1, 2, 3]);
    expect(gateway.emitBookLinksChanged).toHaveBeenCalledTimes(2);
    expect(gateway.emitBookLinksChanged).toHaveBeenCalledWith({ libraryId: 10, bookIds: [1] });
    expect(gateway.emitBookLinksChanged).toHaveBeenCalledWith({ libraryId: 20, bookIds: [2, 3] });
  });

  it('sends a new link to both libraries without naming the other side', async () => {
    const { service, repository, gateway } = await makeService();
    repository.findBookLibraries.mockResolvedValue([
      { bookId: 5, libraryId: 10 },
      { bookId: 6, libraryId: 20 },
    ]);

    await service.link({ bookIds: [5, 6] }, USER);

    expect(gateway.emitBookLinksChanged.mock.calls).toEqual([[{ libraryId: 10, bookIds: [5] }], [{ libraryId: 20, bookIds: [6] }]]);
  });

  it('drops every reader cached statistics when a link or unlink regroups works', async () => {
    const { service, repository, readingAttemptEvents } = await makeService();

    await service.link({ bookIds: [5, 6] }, USER);
    expect(readingAttemptEvents.notifyChanged).toHaveBeenCalledWith(null);

    readingAttemptEvents.notifyChanged.mockClear();
    repository.findMemberships.mockResolvedValue([{ bookId: 5, groupId: 40, leadBookId: 5 }]);
    repository.findMemberIds.mockResolvedValue([5, 6]);
    await service.unlink(5, USER);
    expect(readingAttemptEvents.notifyChanged).toHaveBeenCalledWith(null);

    readingAttemptEvents.notifyChanged.mockClear();
    repository.findMemberships.mockResolvedValue([]);
    await service.unlink(9, USER);
    expect(readingAttemptEvents.notifyChanged).not.toHaveBeenCalled();
  });

  it('still answers when the broadcast fails', async () => {
    const { service, repository, gateway } = await makeService();
    repository.findBookLibraries.mockRejectedValue(new Error('db down'));

    await expect(service.link({ bookIds: [5, 6] }, USER)).resolves.toMatchObject({ groupId: 40 });
    expect(gateway.emitBookLinksChanged).not.toHaveBeenCalled();
  });
});

describe('BookLinkService group', () => {
  it('reads the members the user may see through the book service', async () => {
    const { service, bookService } = await makeService();
    const books = [
      { bookId: 5, libraryId: 10, libraryName: 'Ebooks', title: 'Kindred', formats: ['epub'], mediaKind: 'ebook', status: 'present', isLead: true },
      {
        bookId: 6,
        libraryId: 20,
        libraryName: 'Audio',
        title: 'Kindred',
        formats: ['m4b'],
        mediaKind: 'audiobook',
        status: 'present',
        isLead: false,
      },
    ];
    bookService.findLinkGroupMembers.mockResolvedValue(books);

    await expect(service.link({ bookIds: [5, 6] }, USER)).resolves.toEqual({ groupId: 40, leadBookId: 5, books });
    expect(bookService.findLinkGroupMembers).toHaveBeenCalledWith(40, USER);
  });
});

describe('BookLinkService.linkSameWork', () => {
  it('starts a group led by the shelf book, with no access check, and tells both libraries', async () => {
    const { service, repository, bookService, gateway, readingAttemptEvents } = await makeService();
    repository.findBookLibraries.mockResolvedValue([
      { bookId: 2588, libraryId: 16 },
      { bookId: 6618, libraryId: 14 },
    ]);

    await expect(service.linkSameWork(2588, 6618, 1)).resolves.toBe('linked');

    expect(bookService.verifyBookAccess).not.toHaveBeenCalled();
    expect(repository.createGroup).toHaveBeenCalledWith({}, 2588, 1);
    expect(repository.addMembers).toHaveBeenCalledWith({}, 40, [2588, 6618], 1);
    expect(repository.findBookLibraries).toHaveBeenCalledWith([2588, 6618]);
    expect(gateway.emitBookLinksChanged).toHaveBeenCalledTimes(2);
    expect(readingAttemptEvents.notifyChanged).toHaveBeenCalledWith(null);
  });

  it('joins the group the shelf book is already in and keeps its main edition', async () => {
    const { service, repository } = await makeService();
    repository.findMemberships.mockResolvedValue([{ bookId: 2588, groupId: 270, leadBookId: 5281 }]);
    repository.findMemberIds.mockResolvedValue([2588, 5281]);

    await expect(service.linkSameWork(2588, 6618, 1)).resolves.toBe('linked');

    expect(repository.createGroup).not.toHaveBeenCalled();
    expect(repository.setLead).not.toHaveBeenCalled();
    expect(repository.addMembers).toHaveBeenCalledWith({}, 270, [6618], 1);
  });

  it('writes nothing when the two are already linked', async () => {
    const { service, repository, gateway } = await makeService();
    repository.findMemberships.mockResolvedValue([
      { bookId: 2588, groupId: 270, leadBookId: 2588 },
      { bookId: 6618, groupId: 270, leadBookId: 2588 },
    ]);

    await expect(service.linkSameWork(2588, 6618, 1)).resolves.toBe('already_linked');

    expect(repository.addMembers).not.toHaveBeenCalled();
    expect(repository.absorbGroups).not.toHaveBeenCalled();
    expect(gateway.emitBookLinksChanged).not.toHaveBeenCalled();
  });

  it('never merges two groups without a person', async () => {
    const { service, repository } = await makeService();
    repository.findMemberships.mockResolvedValue([
      { bookId: 2588, groupId: 270, leadBookId: 2588 },
      { bookId: 6618, groupId: 300, leadBookId: 6618 },
    ]);

    await expect(service.linkSameWork(2588, 6618, 1)).resolves.toBe('linked_elsewhere');
    expect(repository.addMembers).not.toHaveBeenCalled();
    expect(repository.absorbGroups).not.toHaveBeenCalled();
  });

  it('records no user for a link the system makes on its own', async () => {
    const { service, repository } = await makeService();

    await expect(service.linkSameWork(2588, 6618, null)).resolves.toBe('linked');

    expect(repository.createGroup).toHaveBeenCalledWith({}, 2588, null);
    expect(repository.addMembers).toHaveBeenCalledWith({}, 40, [2588, 6618], null);
  });

  it('leaves a full group alone', async () => {
    const { service, repository } = await makeService();
    repository.findMemberships.mockResolvedValue([{ bookId: 2588, groupId: 270, leadBookId: 2588 }]);
    repository.findMemberIds.mockResolvedValue(Array.from({ length: BOOK_LINK_MAX_MEMBERS }, (_, index) => index + 1));

    await expect(service.linkSameWork(2588, 6618, 1)).resolves.toBe('group_full');
    expect(repository.addMembers).not.toHaveBeenCalled();
  });
});

describe('BookLinkService.linkSameWorkAs', () => {
  const EDITOR = { id: 9, isSuperuser: false, permissions: [Permission.LibraryEditMetadata] } as unknown as RequestUser;
  const REQUESTER = { id: 9, isSuperuser: false, permissions: [Permission.BookRequestAccess] } as unknown as RequestUser;

  it('links like a person would when the user may edit both books and the group', async () => {
    const { service, repository, bookService } = await makeService();
    repository.findMemberships.mockResolvedValue([{ bookId: 5, groupId: 40, leadBookId: 5 }]);
    repository.findMemberIds.mockResolvedValue([5, 3]);

    await expect(service.linkSameWorkAs(5, 6, EDITOR)).resolves.toBe('linked');
    expect(bookService.verifyBookAccess).toHaveBeenCalledWith(5, EDITOR, 'editor');
    expect(bookService.verifyBookAccess).toHaveBeenCalledWith(6, EDITOR, 'editor');
    expect(bookService.verifyBookAccess).toHaveBeenCalledWith(3, EDITOR, 'editor');
    expect(repository.addMembers).toHaveBeenCalledWith(expect.anything(), 40, [6], 9);
  });

  it('refuses a user without the permission to edit book details, before reading anything', async () => {
    const { service, repository, bookService } = await makeService();

    await expect(service.linkSameWorkAs(5, 6, REQUESTER)).rejects.toBeInstanceOf(ForbiddenException);
    expect(bookService.verifyBookAccess).not.toHaveBeenCalled();
    expect(repository.addMembers).not.toHaveBeenCalled();
  });

  it('refuses a book the user cannot edit', async () => {
    const { service, repository, bookService } = await makeService();
    bookService.verifyBookAccess.mockImplementation((bookId: number) =>
      bookId === 6 ? Promise.reject(new ForbiddenException()) : Promise.resolve(),
    );

    await expect(service.linkSameWorkAs(5, 6, EDITOR)).rejects.toBeInstanceOf(ForbiddenException);
    expect(repository.addMembers).not.toHaveBeenCalled();
  });

  it('answers whether the person may make that link, with the same checks and without writing', async () => {
    const { service, repository, bookService } = await makeService();
    repository.findMemberships.mockResolvedValue([{ bookId: 5, groupId: 40, leadBookId: 5 }]);
    repository.findMemberIds.mockResolvedValue([5, 77]);
    await expect(service.canLinkSameWorkAs(5, 6, EDITOR)).resolves.toBe(true);
    await expect(service.canLinkSameWorkAs(5, 6, REQUESTER)).resolves.toBe(false);
    bookService.verifyBookAccess.mockImplementation((bookId: number) =>
      bookId === 77 ? Promise.reject(new NotFoundException()) : Promise.resolve(),
    );
    await expect(service.canLinkSameWorkAs(5, 6, EDITOR)).resolves.toBe(false);
    bookService.verifyBookAccess.mockRejectedValue(new Error('database is gone'));
    await expect(service.canLinkSameWorkAs(5, 6, EDITOR)).rejects.toThrow('database is gone');
    expect(repository.addMembers).not.toHaveBeenCalled();
  });

  it('refuses a member that joined the group after the check, read again under the link lock', async () => {
    const { service, repository } = await makeService();
    repository.findMemberships.mockResolvedValue([{ bookId: 5, groupId: 40, leadBookId: 5 }]);
    repository.findMemberIds.mockResolvedValueOnce([5, 3]).mockResolvedValueOnce([5, 3, 99]);

    await expect(service.linkSameWorkAs(5, 6, EDITOR)).rejects.toMatchObject({ response: { errorCode: LINK_GROUP_NOT_EDITABLE_ERROR_CODE } });
    expect(repository.addMembers).not.toHaveBeenCalled();
  });

  it('keeps linking on the system word, with no member check, for the scanner and import pairing', async () => {
    const { service, repository } = await makeService();
    repository.findMemberships.mockResolvedValue([{ bookId: 5, groupId: 40, leadBookId: 5 }]);
    repository.findMemberIds.mockResolvedValue([5, 99]);
    await expect(service.linkSameWork(5, 6, null)).resolves.toBe('linked');
  });

  it('refuses to join a group holding a book the user cannot edit, without naming it', async () => {
    const { service, repository, bookService } = await makeService();
    repository.findMemberships.mockResolvedValue([{ bookId: 5, groupId: 40, leadBookId: 5 }]);
    repository.findMemberIds.mockResolvedValue([5, 77]);
    bookService.verifyBookAccess.mockImplementation((bookId: number) =>
      bookId === 77 ? Promise.reject(new NotFoundException()) : Promise.resolve(),
    );

    await expect(service.linkSameWorkAs(5, 6, EDITOR)).rejects.toMatchObject({ response: { errorCode: LINK_GROUP_NOT_EDITABLE_ERROR_CODE } });
    expect(repository.addMembers).not.toHaveBeenCalled();
  });
});

describe('BookLinkService main edition', () => {
  it('needs editor access to every edition, not only the new main one', async () => {
    const { service, repository, bookService } = await makeService();
    repository.findMemberships.mockResolvedValue([{ bookId: 6, groupId: 40, leadBookId: 5 }]);
    repository.findMemberIds.mockResolvedValue([5, 6, 7]);
    bookService.verifyBookAccess.mockImplementation((bookId: number) =>
      bookId === 7 ? Promise.reject(new ForbiddenException('Insufficient library access level')) : Promise.resolve(),
    );

    await expect(service.setLead(40, { leadBookId: 6 }, USER)).rejects.toMatchObject({
      response: { errorCode: 'LINK_GROUP_NOT_EDITABLE' },
    });
    expect(repository.setLead).not.toHaveBeenCalled();
  });

  it('changes the main edition when every edition is editable', async () => {
    const { service, repository, bookService } = await makeService();
    repository.findMemberships.mockResolvedValue([{ bookId: 6, groupId: 40, leadBookId: 5 }]);
    repository.findMemberIds.mockResolvedValue([5, 6]);

    await service.setLead(40, { leadBookId: 6 }, USER);

    expect(bookService.verifyBookAccess).toHaveBeenCalledWith(5, USER, 'editor');
    expect(repository.setLead).toHaveBeenCalledWith({}, 40, 6);
  });
});
