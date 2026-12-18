import { BadRequestException, ForbiddenException, HttpException, Logger, NotFoundException } from '@nestjs/common';
import {
  BOOK_REQUEST_SELECT_ALL_LIMIT,
  FULFILLABLE_BOOK_REQUEST_STATUSES,
  NotificationType,
  Permission,
  withRequiredPermissions,
  type BookDockMetadata,
} from '@bookorbit/types';

import type { BookRequestRow } from '../../db/schema';
import { mergeBookDockMetadata } from '../book-dock/book-dock-finalize.service';
import { BookLinkService } from '../book-link/book-link.service';
import { emptyReadAlongPairsStore } from '../read-aloud-pairs/read-aloud-pairs-store';
import { WorkMatchService, type WorkVisibility } from '../work-match/work-match.service';
import type { WorkBookRow, WorkMatchRepository } from '../work-match/work-match.repository';
import { BookRequestAttributionService } from './book-request-attribution.service';
import { BookRequestDedupeService } from './book-request-dedupe.service';
import { BookRequestNotifier } from './book-request-notifier.service';
import { BookRequestService } from './book-request.service';
import { requestImportIdentity } from './fulfillment/request-import-identity';
import { RequestImportPairingService } from './fulfillment/request-import-pairing.service';
import type { RequestUser } from '../../common/types/request-user';

/**
 * A moderator as the assignment path actually builds one: `manage_book_requests` resolves through
 * `PERMISSION_REQUIRES`, so the route guard these branches sit behind lets them through.
 */
function moderator(overrides: Partial<RequestUser> = {}): RequestUser {
  return user({ permissions: withRequiredPermissions([Permission.ManageBookRequests]), ...overrides });
}

function user(overrides: Partial<RequestUser> = {}): RequestUser {
  return {
    id: 1,
    username: 'reader',
    name: 'Reader',
    email: null,
    active: true,
    isSuperuser: false,
    isDefaultPassword: false,
    tokenVersion: 1,
    settings: {},
    avatarUrl: null,
    provisioningMethod: 'local',
    permissions: [Permission.BookRequestAccess],
    contentFilters: {},
    ...overrides,
  } as RequestUser;
}

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 10,
    userId: 1,
    mediaKind: 'ebook',
    status: 'pending',
    title: 'Dune',
    subtitle: null,
    authors: ['Frank Herbert'],
    seriesName: null,
    seriesIndex: null,
    isbn10: null,
    isbn13: null,
    publishedYear: null,
    language: null,
    coverUrl: null,
    providerKey: null,
    providerId: null,
    metadataSources: [],
    preferredFormats: [],
    note: null,
    targetLibraryId: null,
    targetFolderId: null,
    decidedByUserId: null,
    decidedAt: null,
    decisionNote: null,
    matchedBookId: null,
    bookDockFileId: null,
    selfServe: false,
    fulfillerUserId: null,
    statusReason: null,
    dedupeKey: 'work:dune:frankherbert:ebook',
    createdAt: new Date('2026-08-01T00:00:00Z'),
    updatedAt: new Date('2026-08-01T00:00:00Z'),
    ...overrides,
  };
}

function joined(overrides: Record<string, unknown> = {}) {
  return {
    request: row(overrides),
    requesterUsername: 'reader',
    requesterName: 'Reader',
    decidedByUsername: null,
    decidedByName: null,
    targetLibraryName: null,
  };
}

function makeService(
  overrides: {
    repo?: Record<string, unknown>;
    dedupe?: Record<string, unknown>;
    removal?: Record<string, unknown>;
    downloads?: Record<string, unknown>;
    automationSettings?: Record<string, unknown>;
    libraryService?: Record<string, unknown>;
    companions?: Record<string, unknown>;
    /** The user a delegated submission names, as `AuthService` would resolve them. */
    actingUser?: RequestUser | null;
    /** The requester's own default request language. */
    defaultLanguage?: string | null;
  } = {},
) {
  const repo = {
    findById: vi.fn().mockResolvedValue(joined()),
    findAll: vi.fn().mockResolvedValue({ items: [], total: 0 }),
    findRequesterOptions: vi.fn().mockResolvedValue([]),
    create: vi.fn().mockResolvedValue(row()),
    createWithinSelfServeCap: vi.fn().mockResolvedValue(row()),
    claimForSelfServe: vi.fn().mockResolvedValue(null),
    update: vi.fn().mockResolvedValue(row()),
    updateIf: vi.fn().mockImplementation((id: number, _expected: unknown, patch: Record<string, unknown>) => Promise.resolve(row({ id, ...patch }))),
    addSubscriber: vi.fn().mockResolvedValue(undefined),
    isSubscriber: vi.fn().mockResolvedValue(false),
    findSubscribers: vi.fn().mockResolvedValue(new Map()),
    findDismissedRequestIds: vi.fn().mockResolvedValue(new Set()),
    dismiss: vi.fn().mockResolvedValue(undefined),
    dismissIf: vi.fn().mockResolvedValue(true),
    restore: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(true),
    findInterestedUserIds: vi.fn().mockResolvedValue([1]),
    countLiveSelfServeForUser: vi.fn().mockResolvedValue(0),
    countByStatuses: vi.fn().mockResolvedValue(0),
    countForUser: vi.fn().mockResolvedValue(0),
    bookExists: vi.fn().mockResolvedValue(true),
    findBookLibraryId: vi.fn().mockResolvedValue(3),
    findLibraryNames: vi.fn().mockResolvedValue(new Map([[7, 'Audiobooks']])),
    findLibraryBookLanguages: vi.fn().mockResolvedValue([]),
    bookDockFileExists: vi.fn().mockResolvedValue(true),
    folderBelongsToLibrary: vi.fn().mockResolvedValue(true),
    createPair: vi.fn().mockResolvedValue([]),
    linkCompanions: vi.fn().mockResolvedValue(true),
    setTargetBookIfUnset: vi.fn().mockResolvedValue(true),
    setSourceBookIfUnset: vi.fn().mockResolvedValue(true),
    findByIds: vi.fn().mockResolvedValue([]),
    findBookPlacement: vi.fn().mockResolvedValue(undefined),
    findBookMediaKinds: vi.fn().mockResolvedValue(new Set()),
    ...overrides.repo,
  };
  const dedupe = {
    findActiveRequestFor: vi.fn().mockResolvedValue(undefined),
    findOwnedBookFor: vi.fn().mockResolvedValue(null),
    ownedHint: vi.fn().mockResolvedValue(null),
    checkAvailability: vi.fn().mockResolvedValue([]),
    ...overrides.dedupe,
  };
  const libraryService = {
    verifyAccess: vi.fn().mockResolvedValue(undefined),
    findAccessibleLibraryIds: vi.fn().mockResolvedValue([1]),
    findUserIdsWithAccess: vi.fn().mockResolvedValue(new Set([1])),
    ...overrides.libraryService,
  };
  // Answers the way the real scope does: every library for a superuser, the user's grants otherwise.
  const libraryScope = {
    visibleIdsOrAll: vi.fn((subject: RequestUser) =>
      subject.isSuperuser ? Promise.resolve(null) : libraryService.findAccessibleLibraryIds(subject),
    ),
  };
  const notifications = { notify: vi.fn().mockResolvedValue(undefined) };
  const contentFilterRepo = {
    hasAnyContentFilters: vi.fn().mockResolvedValue(new Set<number>()),
    findExemptUserIds: vi.fn().mockResolvedValue(new Set<number>()),
  };
  const notifier = new BookRequestNotifier(notifications as never, repo as never, libraryService as never, contentFilterRepo as never);
  const downloads = {
    findLatestForRequests: vi.fn().mockResolvedValue(new Map()),
    findById: vi.fn().mockResolvedValue({ id: 11, requestId: 10, status: 'downloading' }),
    failInFlightForRequest: vi.fn().mockResolvedValue(0),
    ...overrides.downloads,
  };

  const automation = { considerRequest: vi.fn() };
  // Nothing pinned for the instance, so the destination stays whatever the request itself names.
  const automationSettings = {
    resolveDestinationFor: vi.fn().mockResolvedValue({ libraryId: null, folderId: null }),
    get: vi.fn().mockResolvedValue({ autoGrabEnabled: true }),
    defaultFolderIn: vi.fn().mockResolvedValue(null),
    ...overrides.automationSettings,
  };
  const removal = {
    removeLatestForRequest: vi.fn().mockResolvedValue({ removed: false, error: null }),
    removeAttempt: vi.fn().mockResolvedValue(true),
    ...overrides.removal,
  };
  // The summary caches on the broadcast count, so the stub has to move it the way the real one does.
  const gateway: { changeVersion: number; emitChanged: ReturnType<typeof vi.fn> } = {
    changeVersion: 0,
    emitChanged: vi.fn(() => {
      gateway.changeVersion++;
    }),
  };
  // The real one: delegation is a security rule, so a stub here would assert nothing.
  const auth = { findActingUser: vi.fn().mockResolvedValue(overrides.actingUser ?? null) };
  const attribution = new BookRequestAttributionService(auth as never);

  const companions = { handOn: vi.fn().mockResolvedValue(false), ...overrides.companions };
  const preferences = { getBookRequestPreferences: vi.fn().mockResolvedValue({ defaultLanguage: overrides.defaultLanguage ?? null }) };

  const service = new BookRequestService(
    repo as never,
    dedupe as never,
    libraryService as never,
    notifier,
    downloads as never,
    automation as never,
    automationSettings as never,
    removal as never,
    gateway as never,
    attribution,
    {} as never,
    companions as never,
    libraryScope as never,
    preferences as never,
  );

  return {
    service,
    repo,
    dedupe,
    libraryService,
    notifications,
    downloads,
    automation,
    automationSettings,
    removal,
    gateway,
    auth,
    companions,
    preferences,
  };
}

const dto = { title: 'Dune', mediaKind: 'ebook' as const, authors: ['Frank Herbert'] };

/** What the work matcher answers for a copy it is sure of. */
function certainCopy(bookId: number) {
  return { bookId, libraryId: 1, confidence: 'certain' as const, matchedOn: 'isbn' as const, viaBookId: null, media: ['ebook' as const] };
}

describe('BookRequestService.submit', () => {
  it('creates a pending request and notifies approvers', async () => {
    const { service, repo, notifications } = makeService();
    const result = await service.submit(dto, user());

    expect(result.subscribed).toBe(false);
    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'pending', title: 'Dune', dedupeKey: 'work:dune:frankherbert:ebook' }),
      // Every key this work could have hashed to, so a later requester reaching it another way
      // collides with this row rather than opening a second one.
      expect.arrayContaining(['work:dune:frankherbert:ebook']),
    );
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        type: NotificationType.BookRequestSubmitted,
        actionUrl: '/requests?tab=all',
        scope: { kind: 'permission', permission: Permission.ManageBookRequests },
      }),
    );
  });

  it('rejects a blank title rather than storing one', async () => {
    const { service, repo } = makeService();
    await expect(service.submit({ ...dto, title: '   ' }, user())).rejects.toThrow(BadRequestException);
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('normalizes and persists every provider identifier behind a grouped result', async () => {
    const { service, repo, dedupe } = makeService();
    const metadataSources = [
      {
        providerKey: ' google ',
        providerId: ' volume-1 ',
        providerLabel: ' Google Books ',
        isbn10: ' 0441013597 ',
        isbn13: undefined,
      },
      {
        providerKey: 'amazon',
        providerId: 'edition-2',
        providerLabel: '   ',
        isbn10: undefined,
        isbn13: ' 9781250301697 ',
      },
      {
        providerKey: 'google',
        providerId: 'volume-1',
        providerLabel: 'Duplicate',
        isbn10: null,
        isbn13: null,
      },
    ];

    await service.submit({ ...dto, metadataSources } as never, user());

    const expected = [
      {
        providerKey: 'google',
        providerId: 'volume-1',
        providerLabel: 'Google Books',
        isbn10: '0441013597',
        isbn13: null,
      },
      {
        providerKey: 'amazon',
        providerId: 'edition-2',
        providerLabel: 'amazon',
        isbn10: null,
        isbn13: '9781250301697',
      },
    ];
    expect(dedupe.findActiveRequestFor).toHaveBeenCalledWith(expect.objectContaining({ metadataSources: expected }));
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ metadataSources: expected }), expect.any(Array));
  });

  it('attaches a second requester to the live request instead of creating a duplicate', async () => {
    const existing = row({ id: 7, userId: 2 });
    const { service, repo } = makeService({ dedupe: { findActiveRequestFor: vi.fn().mockResolvedValue(existing) } });
    repo.findById.mockResolvedValue(joined({ id: 7, userId: 2 }));

    const result = await service.submit(dto, user());

    expect(result.subscribed).toBe(true);
    expect(repo.addSubscriber).toHaveBeenCalledWith(7, 1);
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('reuses an existing hidden copy when the requester may see books they request', async () => {
    const { service, repo, dedupe, automation, notifications } = makeService({
      dedupe: { findOwnedBookFor: vi.fn().mockResolvedValue(certainCopy(42)) },
    });
    repo.create.mockResolvedValue(row({ status: 'available', matchedBookId: 42 }));
    repo.findById.mockResolvedValue(joined({ status: 'available', matchedBookId: 42 }));

    const result = await service.submit(
      dto,
      user({ contentFilters: { includeTagIds: [9], excludeTagIds: [], includeGenreIds: [], excludeGenreIds: [], exemptRequestsFromUserId: 1 } }),
    );

    // Exempted from the filters for what they request, so the lookup looks past them.
    expect(dedupe.findOwnedBookFor).toHaveBeenCalledWith(expect.objectContaining({ title: 'Dune' }), { libraryIds: [1] }, []);
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'available', matchedBookId: 42 }), expect.any(Array));
    expect(result.request.status).toBe('available');
    expect(automation.considerRequest).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalledWith(expect.objectContaining({ type: NotificationType.BookRequestSubmitted }));
  });

  it('still looks for an owned copy without the exemption, but only among books the filters show', async () => {
    const findOwnedBookFor = vi.fn().mockResolvedValue(null);
    const { service, repo } = makeService({ dedupe: { findOwnedBookFor } });
    const contentFilters = { includeTagIds: [9], excludeTagIds: [], includeGenreIds: [], excludeGenreIds: [] };

    await service.submit(dto, user({ contentFilters }));

    expect(findOwnedBookFor).toHaveBeenCalledWith(expect.objectContaining({ title: 'Dune' }), { libraryIds: [1], contentFilters }, []);
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending', matchedBookId: null }), expect.any(Array));
  });

  it('does not subscribe the owner to their own live request', async () => {
    const existing = row({ id: 7, userId: 1 });
    const { service, repo } = makeService({ dedupe: { findActiveRequestFor: vi.fn().mockResolvedValue(existing) } });
    repo.findById.mockResolvedValue(joined({ id: 7 }));

    await service.submit(dto, user());
    expect(repo.addSubscriber).not.toHaveBeenCalled();
  });

  it('folds a duplicate in rather than opening a second request', async () => {
    const { service, repo } = makeService({ dedupe: { findActiveRequestFor: vi.fn().mockResolvedValue(row({ id: 7, userId: 2 })) } });
    await service.submit(dto, user());
    expect(repo.create).not.toHaveBeenCalled();
  });

  /**
   * One live request per work, so a self-fulfiller's own row cannot be opened alongside somebody
   * else's. Subscribing them and stopping there is what the fold does for everybody else, and for
   * them it is a dead end: they asked to fetch the book and are handed a request every fulfilment
   * route then refuses them on.
   */
  describe('a self-fulfiller colliding with somebody else', () => {
    const fulfiller = () => user({ permissions: [Permission.BookRequestAccess, Permission.BookRequestSelfFulfill] });

    function collidingWith(existing: Record<string, unknown>, repoOverrides: Record<string, unknown> = {}) {
      const harness = makeService({
        dedupe: { findActiveRequestFor: vi.fn().mockResolvedValue(row({ id: 7, userId: 2, targetLibraryId: 1, ...existing })) },
        repo: { claimForSelfServe: vi.fn().mockResolvedValue(row({ id: 7, userId: 2, selfServe: true, fulfillerUserId: 1 })), ...repoOverrides },
      });
      harness.repo.findById.mockResolvedValue(joined({ id: 7, userId: 2, selfServe: true, fulfillerUserId: 1 }));
      return harness;
    }

    it('takes on an undriven request so the caller can reach the picker', async () => {
      const { service, repo } = collidingWith({ status: 'pending' });

      const result = await service.submit({ ...dto, selfServe: true }, fulfiller());

      expect(repo.claimForSelfServe).toHaveBeenCalledWith(7, 1, ['pending', 'approved'], 10);
      expect(result.request.fulfillerUserId).toBe(1);
      expect(repo.createWithinSelfServeCap).not.toHaveBeenCalled();
    });

    /** They still asked for the book, so they still want telling when it lands. */
    it('subscribes them to the request they took on', async () => {
      const { service, repo } = collidingWith({ status: 'pending' });

      await service.submit({ ...dto, selfServe: true }, fulfiller());

      expect(repo.addSubscriber).toHaveBeenCalledWith(7, 1);
    });

    /** A request that was waiting on a decision has effectively had one, so its requester is told. */
    it('tells the person whose request it was that somebody is fetching it', async () => {
      const { service, notifications } = collidingWith({ status: 'pending' });

      await service.submit({ ...dto, selfServe: true }, fulfiller());

      expect(notifications.notify).toHaveBeenCalledWith(
        expect.objectContaining({ type: NotificationType.BookRequestApproved, message: expect.stringContaining('is fetching it') }),
      );
    });

    it('leaves a request somebody already grabbed a release for alone', async () => {
      const { service, repo, downloads } = collidingWith({ status: 'approved' });
      downloads.findLatestForRequests.mockResolvedValue(
        new Map([[7, { download: { id: 3, requestId: 7, createdAt: new Date('2026-08-01T00:00:00Z') } }]]),
      );

      await service.submit({ ...dto, selfServe: true }, fulfiller());

      expect(repo.claimForSelfServe).not.toHaveBeenCalled();
    });

    it('leaves a request another self-server is already driving alone', async () => {
      const { service, repo } = collidingWith({ status: 'approved', selfServe: true });

      await service.submit({ ...dto, selfServe: true }, fulfiller());

      expect(repo.claimForSelfServe).not.toHaveBeenCalled();
    });

    /**
     * The same rule a fresh self-serve submission is held to: nobody reviews where a self-server
     * files a book, so an unreachable destination would let them write into a library they cannot
     * even read.
     */
    it('leaves a request alone whose destination the caller cannot reach', async () => {
      const { service, repo, libraryService } = collidingWith({ status: 'pending', targetLibraryId: 9 });
      libraryService.findAccessibleLibraryIds.mockResolvedValue([1]);

      await service.submit({ ...dto, selfServe: true }, fulfiller());

      expect(repo.claimForSelfServe).not.toHaveBeenCalled();
      expect(repo.addSubscriber).toHaveBeenCalledWith(7, 1);
    });

    /** Somebody deciding on it between the read and the write wins; they are subscribed instead. */
    it('subscribes them when the conditional claim finds it already moved on', async () => {
      const { service, repo } = collidingWith({ status: 'pending' }, { claimForSelfServe: vi.fn().mockResolvedValue(null) });

      const result = await service.submit({ ...dto, selfServe: true }, fulfiller());

      expect(result.subscribed).toBe(true);
      expect(repo.addSubscriber).toHaveBeenCalledWith(7, 1);
    });

    /** Pressing Download twice folds them into their own row, which was never a dead end. */
    it('does not take on a request that is already theirs', async () => {
      const { service, repo } = collidingWith({ status: 'pending', userId: 1 });

      await service.submit({ ...dto, selfServe: true }, fulfiller());

      expect(repo.claimForSelfServe).not.toHaveBeenCalled();
    });

    /** Nothing changes for two ordinary requesters: neither of them was going to drive it. */
    it('never takes one on for a requester who is not fulfilling it themselves', async () => {
      const { service, repo } = collidingWith({ status: 'pending' });

      const result = await service.submit(dto, user());

      expect(repo.claimForSelfServe).not.toHaveBeenCalled();
      expect(result.subscribed).toBe(true);
    });
  });

  it('auto-approves and skips the approver notification for an auto-approve user', async () => {
    const { service, repo, notifications, automation } = makeService();
    repo.create.mockResolvedValue(row({ status: 'approved' }));

    await service.submit({ ...dto, targetLibraryId: 5 }, user({ permissions: [Permission.BookRequestAccess, Permission.BookRequestAutoApprove] }));

    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'approved', decidedByUserId: 1 }), expect.any(Array));
    expect(notifications.notify).not.toHaveBeenCalled();
    // Skipping the notification here is only safe because automation knows nobody was told, and
    // announces the request itself if it ends up handing it back.
    expect(automation.considerRequest).toHaveBeenCalledWith(10, 'auto_approval');
  });

  it('refuses a self-serve request from somebody without the permission', async () => {
    const { service, repo } = makeService();

    await expect(service.submit({ ...dto, selfServe: true, targetLibraryId: 5 }, user())).rejects.toThrow(ForbiddenException);
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('creates a self-serve request approved and does not let automation race the picker', async () => {
    const { service, repo, automation, notifications } = makeService();
    const fulfiller = user({ permissions: [Permission.BookRequestAccess, Permission.BookRequestSelfFulfill] });

    await service.submit({ ...dto, selfServe: true, targetLibraryId: 5 }, fulfiller);

    expect(repo.createWithinSelfServeCap).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'approved', selfServe: true, decidedByUserId: 1 }),
      expect.any(Array),
      10,
    );
    // The requester is on their way to the picker; an unattended grab would take a different release.
    expect(automation.considerRequest).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  /**
   * The instance default exists for requesters who cannot see where their book lands, because an
   * approver checks it for them. A self-server has no approver, so it has to be somewhere they can
   * actually reach or they would be writing into a library they cannot read.
   */
  it('refuses a self-serve request whose only destination is an instance default the caller cannot reach', async () => {
    const { service, repo, libraryService } = makeService({
      automationSettings: { resolveDestinationFor: vi.fn().mockResolvedValue({ libraryId: 9, folderId: null }) },
    });
    libraryService.findAccessibleLibraryIds.mockResolvedValue([1, 2]);

    const fulfiller = user({ permissions: [Permission.BookRequestAccess, Permission.BookRequestSelfFulfill] });
    await expect(service.submit({ ...dto, selfServe: true }, fulfiller)).rejects.toThrow(BadRequestException);
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('takes a self-serve request when the instance default is one the caller can reach', async () => {
    const { service, repo, libraryService } = makeService({
      automationSettings: { resolveDestinationFor: vi.fn().mockResolvedValue({ libraryId: 9, folderId: null }) },
    });
    libraryService.findAccessibleLibraryIds.mockResolvedValue([9]);

    const fulfiller = user({ permissions: [Permission.BookRequestAccess, Permission.BookRequestSelfFulfill] });
    await service.submit({ ...dto, selfServe: true }, fulfiller);

    expect(repo.createWithinSelfServeCap).toHaveBeenCalledWith(
      expect.objectContaining({ selfServe: true, targetLibraryId: 9 }),
      expect.any(Array),
      10,
    );
  });

  /**
   * A self-server joins no moderation queue, so what is bounded instead is tracker load. Counting
   * and then inserting is not a cap - two submissions each see nine and both proceed - so the
   * count lives inside the insert's own transaction and the refusal comes back from it.
   */
  it('refuses a self-serve request once too many are already in flight', async () => {
    const { service, repo } = makeService({ repo: { createWithinSelfServeCap: vi.fn().mockResolvedValue(null) } });
    const fulfiller = user({ permissions: [Permission.BookRequestAccess, Permission.BookRequestSelfFulfill] });

    await expect(service.submit({ ...dto, selfServe: true, targetLibraryId: 5 }, fulfiller)).rejects.toThrow(ForbiddenException);
    expect(repo.create).not.toHaveBeenCalled();
  });

  /** An ordinary request is not self-serve work, so it never goes near the cap. */
  it('inserts an ordinary request without the self-serve cap', async () => {
    const { service, repo } = makeService();

    await service.submit(dto, user());

    expect(repo.create).toHaveBeenCalled();
    expect(repo.createWithinSelfServeCap).not.toHaveBeenCalled();
  });

  it('refuses an auto-approved request with no destination library', async () => {
    const { service, repo } = makeService();
    const autoApprover = user({ permissions: [Permission.BookRequestAccess, Permission.BookRequestAutoApprove] });

    await expect(service.submit(dto, autoApprover)).rejects.toThrow(BadRequestException);
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('still takes a request with no destination library from someone whose requests get approved', async () => {
    const { service, repo } = makeService();
    await service.submit(dto, user());
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending', targetLibraryId: null }), expect.any(Array));
  });

  /**
   * The whole point of the instance default: a request that names nowhere still gets a
   * destination, which is what approval and unattended grabbing both refuse to proceed without.
   */
  it('falls back to the instance default for the requested medium', async () => {
    const { service, repo, automationSettings } = makeService({
      automationSettings: { resolveDestinationFor: vi.fn().mockResolvedValue({ libraryId: 7, folderId: 21 }) },
    });

    await service.submit(dto, user());

    expect(automationSettings.resolveDestinationFor).toHaveBeenCalledWith('ebook');
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ targetLibraryId: 7, targetFolderId: 21 }), expect.any(Array));
  });

  it('keeps the requester own library over the instance default', async () => {
    const { service, repo, automationSettings } = makeService({
      automationSettings: { resolveDestinationFor: vi.fn().mockResolvedValue({ libraryId: 7, folderId: 21 }) },
    });

    await service.submit({ ...dto, targetLibraryId: 5 }, user());

    expect(automationSettings.resolveDestinationFor).not.toHaveBeenCalled();
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ targetLibraryId: 5 }), expect.any(Array));
  });

  /**
   * A form that preselects the one library a requester can see names that library and a folder it
   * chose itself. Naming only the library must not turn the operator's folder into the first one.
   */
  it('files a request that names the default library but no folder into the default folder', async () => {
    const { service, repo, automationSettings } = makeService({ automationSettings: { defaultFolderIn: vi.fn().mockResolvedValue(21) } });

    await service.submit({ ...dto, targetLibraryId: 7 }, user());

    expect(automationSettings.defaultFolderIn).toHaveBeenCalledWith('ebook', 7);
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ targetLibraryId: 7, targetFolderId: 21 }), expect.any(Array));
  });

  it('keeps the folder the requester named inside the default library', async () => {
    const { service, repo, automationSettings } = makeService({ automationSettings: { defaultFolderIn: vi.fn().mockResolvedValue(21) } });

    await service.submit({ ...dto, targetLibraryId: 7, targetFolderId: 20 }, user());

    expect(automationSettings.defaultFolderIn).not.toHaveBeenCalled();
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ targetLibraryId: 7, targetFolderId: 20 }), expect.any(Array));
  });

  it('leaves the folder open for a library the instance has no default for', async () => {
    const { service, repo, automationSettings } = makeService();

    await service.submit({ ...dto, targetLibraryId: 5 }, user());

    expect(automationSettings.defaultFolderIn).toHaveBeenCalledWith('ebook', 5);
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ targetLibraryId: 5, targetFolderId: null }), expect.any(Array));
  });

  it('does not look for a default folder when no library was named', async () => {
    const { service, automationSettings } = makeService();

    await service.submit(dto, user());

    expect(automationSettings.defaultFolderIn).not.toHaveBeenCalled();
  });

  /**
   * The operator picked the default for the whole instance, so it is not filtered by what this
   * requester happens to be able to browse. Checking it would put the request back to having no
   * destination for exactly the users the default is there to serve.
   */
  it('does not check the requester access against the instance default', async () => {
    const { service, repo, libraryService } = makeService({
      automationSettings: { resolveDestinationFor: vi.fn().mockResolvedValue({ libraryId: 7, folderId: 21 }) },
    });

    await service.submit(dto, user());

    expect(libraryService.verifyAccess).not.toHaveBeenCalled();
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ targetLibraryId: 7 }), expect.any(Array));
  });

  it('refuses a destination folder that is not in the destination library', async () => {
    const { service, repo } = makeService({ repo: { folderBelongsToLibrary: vi.fn().mockResolvedValue(false) } });

    await expect(service.submit({ ...dto, targetLibraryId: 5, targetFolderId: 8 }, user())).rejects.toThrow(BadRequestException);
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('rejects a target library the requester cannot reach', async () => {
    const { service, repo, libraryService } = makeService();
    libraryService.verifyAccess.mockRejectedValue(new ForbiddenException('No access to this library'));

    await expect(service.submit({ ...dto, targetLibraryId: 9 }, user())).rejects.toThrow(ForbiddenException);
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('attaches the loser of an insert race to the winning request instead of failing', async () => {
    const winner = row({ id: 7, userId: 2 });
    const { service, repo, dedupe } = makeService({
      dedupe: { findActiveRequestFor: vi.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce(winner) },
    });
    repo.create.mockRejectedValue(
      new Error('Failed query', { cause: Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505' }) }),
    );
    repo.findById.mockResolvedValue(joined({ id: 7, userId: 2 }));

    const result = await service.submit(dto, user());

    expect(result.subscribed).toBe(true);
    expect(repo.addSubscriber).toHaveBeenCalledWith(7, 1);
    expect(dedupe.findActiveRequestFor).toHaveBeenCalledTimes(2);
  });

  /** The claim the winner held is free again the moment it settles, so the insert that lost works. */
  it('retries the insert once when the request that won the race has already gone', async () => {
    const { service, repo, dedupe } = makeService();
    repo.create
      .mockRejectedValueOnce(new Error('Failed query', { cause: Object.assign(new Error('duplicate key'), { code: '23505' }) }))
      .mockResolvedValue(row());

    const result = await service.submit(dto, user());

    expect(result.subscribed).toBe(false);
    expect(repo.create).toHaveBeenCalledTimes(2);
    expect(dedupe.findActiveRequestFor).toHaveBeenCalledTimes(2);
  });

  it('retries the insert when the winner is deleted between finding it and reading it back', async () => {
    const winner = row({ id: 7, userId: 2 });
    const { service, repo } = makeService({
      dedupe: { findActiveRequestFor: vi.fn().mockResolvedValueOnce(undefined).mockResolvedValue(winner) },
    });
    repo.create
      .mockRejectedValueOnce(new Error('Failed query', { cause: Object.assign(new Error('duplicate key'), { code: '23505' }) }))
      .mockResolvedValue(row());
    repo.findById.mockResolvedValueOnce(undefined).mockResolvedValue(joined());

    const result = await service.submit(dto, user());

    expect(result.subscribed).toBe(false);
    expect(repo.create).toHaveBeenCalledTimes(2);
  });

  it('joins the winner when the retry loses to a second concurrent insert', async () => {
    const winner = row({ id: 7, userId: 2 });
    const violation = new Error('Failed query', { cause: Object.assign(new Error('duplicate key'), { code: '23505' }) });
    const { service, repo, dedupe } = makeService({
      dedupe: { findActiveRequestFor: vi.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined).mockResolvedValue(winner) },
    });
    repo.create.mockRejectedValue(violation);
    repo.findById.mockResolvedValue(joined({ id: 7, userId: 2 }));

    const result = await service.submit(dto, user());

    expect(result.subscribed).toBe(true);
    expect(repo.create).toHaveBeenCalledTimes(2);
    expect(dedupe.findActiveRequestFor).toHaveBeenCalledTimes(3);
  });

  it('rethrows a unique violation that no live request explains', async () => {
    const { service, repo } = makeService();
    const violation = new Error('Failed query', { cause: Object.assign(new Error('duplicate key'), { code: '23505' }) });
    repo.create.mockRejectedValue(violation);

    await expect(service.submit(dto, user())).rejects.toBe(violation);
  });

  it('rethrows any other database failure untouched', async () => {
    const { service, repo } = makeService();
    repo.create.mockRejectedValue(Object.assign(new Error('connection terminated'), { code: '57P01' }));

    await expect(service.submit(dto, user())).rejects.toThrow('connection terminated');
  });
});

/**
 * Filing a request for somebody else, which is what a front end that its own users sign into needs
 * in order to say who actually asked.
 *
 * Every test here is the same question asked once per decision the submission makes: does this
 * branch ask about the requester, or about whoever holds the token? The answer must always be the
 * requester, or naming somebody quietly hands them the integration's privileges.
 */
describe('BookRequestService.submit on behalf of another user', () => {
  const bob = () => user({ id: 42, username: 'bob', name: 'Bob' });

  it('records the named user as the requester and the caller as who filed it', async () => {
    const { service, repo } = makeService({ actingUser: bob() });

    await service.submit({ ...dto, userId: 42 }, moderator());

    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ userId: 42, createdByUserId: 1 }), expect.anything());
  });

  it('leaves an ordinary request recorded as nobody else having filed it', async () => {
    const { service, repo, auth } = makeService();

    await service.submit(dto, user());

    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ userId: 1, createdByUserId: null }), expect.anything());
    expect(auth.findActingUser).not.toHaveBeenCalled();
  });

  it('treats a caller naming their own id as an ordinary request, with no permission needed', async () => {
    const { service, repo, auth } = makeService();

    await service.submit({ ...dto, userId: 1 }, user());

    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ userId: 1, createdByUserId: null }), expect.anything());
    expect(auth.findActingUser).not.toHaveBeenCalled();
  });

  it('refuses a caller who cannot manage requests, before looking the requester up', async () => {
    const { service, repo, auth } = makeService({ actingUser: bob() });

    await expect(service.submit({ ...dto, userId: 42 }, user())).rejects.toThrow(ForbiddenException);
    expect(repo.create).not.toHaveBeenCalled();
    expect(auth.findActingUser).not.toHaveBeenCalled();
  });

  /**
   * The regression that matters most. A fall back to the caller here would read as defensive and
   * would silently reinstate the mis-attribution the whole feature exists to end.
   */
  it('refuses a requester who cannot be resolved rather than filing under the caller', async () => {
    const { service, repo } = makeService({ actingUser: null });

    await expect(service.submit({ ...dto, userId: 999 }, moderator())).rejects.toThrow(NotFoundException);
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('holds the request for a decision when the requester cannot auto-approve, though the caller can', async () => {
    const { service, repo, automation } = makeService({ actingUser: bob() });
    const caller = moderator({ permissions: withRequiredPermissions([Permission.ManageBookRequests, Permission.BookRequestAutoApprove]) });

    await service.submit({ ...dto, userId: 42 }, caller);

    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending', decidedByUserId: null }), expect.anything());
    expect(automation.considerRequest).not.toHaveBeenCalled();
  });

  it('auto-approves when the requester can, though the caller cannot', async () => {
    const autoApprover = user({ id: 42, name: 'Bob', permissions: [Permission.BookRequestAccess, Permission.BookRequestAutoApprove] });
    const { service, repo, automation } = makeService({ actingUser: autoApprover });

    await service.submit({ ...dto, userId: 42, targetLibraryId: 5 }, moderator());

    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'approved', decidedByUserId: 42 }), expect.anything());
    expect(automation.considerRequest).toHaveBeenCalled();
  });

  it('refuses self-fulfilment the requester does not hold, though the caller holds it', async () => {
    const { service, repo } = makeService({ actingUser: bob() });
    const caller = moderator({ permissions: withRequiredPermissions([Permission.ManageBookRequests, Permission.BookRequestSelfFulfill]) });

    await expect(service.submit({ ...dto, userId: 42, selfServe: true, targetLibraryId: 5 }, caller)).rejects.toThrow(ForbiddenException);
    expect(repo.create).not.toHaveBeenCalled();
    expect(repo.createWithinSelfServeCap).not.toHaveBeenCalled();
  });

  it('uses the caller grants for a delegated submission response, including when joining', async () => {
    const caller = moderator();
    const { service, dedupe, libraryService } = makeService({
      actingUser: bob(),
      repo: { findById: vi.fn().mockResolvedValue({ ...joined({ userId: 42, targetLibraryId: 5 }), targetLibraryName: 'Private' }) },
    });
    libraryService.findAccessibleLibraryIds.mockImplementation((viewer: RequestUser) => Promise.resolve(viewer.id === 42 ? [5] : []));
    const payload = { ...dto, userId: 42, targetLibraryId: 5 };
    expect((await service.submit(payload, caller)).request.targetLibraryName).toBeNull();
    dedupe.findActiveRequestFor.mockResolvedValue(row({ userId: 42, targetLibraryId: 5 }));
    expect((await service.submit(payload, caller)).request.targetLibraryName).toBeNull();
  });

  it('resolves the destination against the requester libraries, not the caller libraries', async () => {
    const { service, libraryService } = makeService({ actingUser: bob() });

    await service.submit({ ...dto, userId: 42, targetLibraryId: 5 }, moderator());

    expect(libraryService.verifyAccess).toHaveBeenCalledWith(expect.objectContaining({ id: 42, isSuperuser: false }), 5);
  });

  /**
   * The cap is enforced inside the insert, keyed on the row it is inserting. Filing under the
   * caller instead would hand every proxied user a fresh allowance of downloads in flight.
   */
  it('counts the downloads-in-flight cap against the requester', async () => {
    const selfFulfiller = user({ id: 42, name: 'Bob', permissions: [Permission.BookRequestAccess, Permission.BookRequestSelfFulfill] });
    const { service, repo } = makeService({ actingUser: selfFulfiller });

    await service.submit({ ...dto, userId: 42, selfServe: true, targetLibraryId: 5 }, moderator());

    expect(repo.createWithinSelfServeCap).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 42, selfServe: true }),
      expect.anything(),
      expect.any(Number),
    );
  });

  /**
   * The branch a happy-path test never reaches: a proxied request for a book somebody already
   * asked for folds into the existing row, and the person subscribed to it has to be the requester
   * or they never hear that their book arrived.
   */
  it('subscribes the requester when the work was already requested', async () => {
    const { service, repo } = makeService({
      actingUser: bob(),
      dedupe: { findActiveRequestFor: vi.fn().mockResolvedValue(row({ id: 7, userId: 2 })) },
    });
    repo.findById.mockResolvedValue(joined({ id: 7, userId: 2 }));

    const result = await service.submit({ ...dto, userId: 42 }, moderator());

    expect(result.subscribed).toBe(true);
    expect(repo.addSubscriber).toHaveBeenCalledWith(7, 42);
  });

  it('names the requester to the approvers, not the account that called', async () => {
    const { service, notifications } = makeService({ actingUser: bob() });

    await service.submit({ ...dto, userId: 42 }, moderator({ name: 'Bookbot' }));

    expect(notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({ type: NotificationType.BookRequestSubmitted, message: expect.stringContaining('Bob') }),
    );
    expect(notifications.notify).not.toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('Bookbot') }));
  });

  it('lets a superuser file for somebody else', async () => {
    const { service, repo } = makeService({ actingUser: bob() });

    await service.submit({ ...dto, userId: 42 }, user({ id: 3, isSuperuser: true }));

    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ userId: 42, createdByUserId: 3 }), expect.anything());
  });
});

describe('BookRequestService.submit language', () => {
  it.each([
    ['spa', 'es'],
    ['English', 'en'],
    ['pt-BR', 'pt'],
  ])('stores a provider language of %s as %s', async (given, stored) => {
    const { service, repo } = makeService();
    await service.submit({ title: 'Dune', mediaKind: 'ebook', language: given } as never, user());
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ language: stored }), expect.any(Array));
  });

  /**
   * The offered list is curated; what a provider already stated is not. Narrowing a request down to
   * only the offered codes would turn a language the matcher handled perfectly well into no filter
   * at all, so a code outside that list still has to survive being stored.
   */
  it('keeps a provider language the dropdown does not happen to offer', async () => {
    const { service, repo } = makeService();
    await service.submit({ title: 'Dune', mediaKind: 'ebook', language: 'ne' } as never, user());
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ language: 'ne' }), expect.any(Array));
  });

  it('stores nothing rather than a filter nothing satisfies', async () => {
    const { service, repo } = makeService();
    await service.submit({ title: 'Dune', mediaKind: 'ebook', language: '' } as never, user());
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ language: null }), expect.any(Array));
  });

  it.each([
    ['en-US', 'en'],
    ['eng', 'en'],
    ['ENG', 'en'],
    ['English', 'en'],
    ['fra', 'fr'],
    ['fre', 'fr'],
    ['French', 'fr'],
    ['français', 'fr'],
    ['bel', 'be'],
    ['kaz', 'kk'],
    ['English (US)', 'en'],
    ['Belarusian', 'be'],
    ['fil', 'fil'],
    ['tgl', 'fil'],
    ['yue', 'yue'],
    ['haw', 'haw'],
  ])('stores %s as %s without asking for the requester default', async (given, stored) => {
    const { service, repo, preferences } = makeService({ defaultLanguage: 'de' });
    await service.submit({ title: 'Dune', mediaKind: 'ebook', language: given } as never, user());
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ language: stored }), expect.any(Array));
    expect(preferences.getBookRequestPreferences).not.toHaveBeenCalled();
  });

  it.each(['eee', 'und', 'UND', 'XXX', 'xx', 'zz-ZZ', 'mul', 'Klingon'])(
    'never stores the junk code %s, and falls back to the requester default language',
    async (given) => {
      const { service, repo, dedupe } = makeService({ defaultLanguage: 'fr' });
      await service.submit({ title: 'Dune', mediaKind: 'ebook', language: given } as never, user());
      expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ language: 'fr' }), expect.any(Array));
      expect(dedupe.findActiveRequestFor).toHaveBeenCalledWith(expect.objectContaining({ language: 'fr' }));
    },
  );

  describe('a junk code and no requester default', () => {
    const intoLibrary = (repo: Record<string, unknown>) =>
      makeService({
        defaultLanguage: null,
        repo,
        automationSettings: { resolveDestinationFor: vi.fn().mockResolvedValue({ libraryId: 3, folderId: 5 }) },
      });

    it('takes the language the destination library books state most often', async () => {
      const { service, repo } = intoLibrary({
        findLibraryBookLanguages: vi.fn().mockResolvedValue(['UND', 'French', 'en']),
        findLibraryNames: vi.fn().mockResolvedValue(new Map([[3, 'Audiobooks - English']])),
      });
      await service.submit({ title: 'Dune', mediaKind: 'ebook', language: 'eee' } as never, user());
      expect(repo.findLibraryBookLanguages).toHaveBeenCalledWith(3);
      expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ language: 'fr', languageUnknown: false }), expect.any(Array));
    });

    it('reads the language from the library name when its books state none', async () => {
      const { service, repo } = intoLibrary({
        findLibraryBookLanguages: vi.fn().mockResolvedValue(['und']),
        findLibraryNames: vi.fn().mockResolvedValue(new Map([[3, 'Audiobooks - French']])),
      });
      await service.submit({ title: 'Dune', mediaKind: 'ebook', language: 'eee' } as never, user());
      expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ language: 'fr', languageUnknown: false }), expect.any(Array));
    });

    it('marks the language unknown, never any language, when the library says nothing either', async () => {
      const { service, repo } = intoLibrary({
        findLibraryBookLanguages: vi.fn().mockResolvedValue([]),
        findLibraryNames: vi.fn().mockResolvedValue(new Map([[3, 'Shelfmark Downloads']])),
      });
      await service.submit({ title: 'Dune', mediaKind: 'ebook', language: 'eee' } as never, user());
      expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ language: null, languageUnknown: true }), expect.any(Array));
    });

    it('marks it unknown with no destination to ask', async () => {
      const { service, repo } = makeService({ defaultLanguage: null });
      await service.submit({ title: 'Dune', mediaKind: 'ebook', language: 'eee' } as never, user());
      expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ language: null, languageUnknown: true }), expect.any(Array));
    });
  });

  it('keeps an empty language as any language, unmarked', async () => {
    const { service, repo } = makeService({ defaultLanguage: 'fr' });
    await service.submit({ title: 'Dune', mediaKind: 'ebook', language: '' } as never, user());
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ language: null, languageUnknown: false }), expect.any(Array));
  });
});

/**
 * `cancel` and `setLanguage` live on the requester controller, whose class guard answers to
 * `BookRequestAccess`. Their moderator branches are only reachable if a `manage_book_requests`
 * grant carries that access with it, which is what makes them worth testing at all.
 */
describe('the moderator role a manage grant produces', () => {
  it('carries the access the guard in front of cancel and language asks for', () => {
    expect(moderator().permissions).toContain(Permission.BookRequestAccess);
  });
});

describe('BookRequestService.cancel', () => {
  it('lets the owner cancel a pending request', async () => {
    const { service, repo } = makeService();
    await service.cancel(10, user());
    expect(repo.updateIf).toHaveBeenCalledWith(10, expect.anything(), expect.objectContaining({ status: 'cancelled' }));
  });

  it('refuses a stranger', async () => {
    const { service } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ userId: 2 })) } });
    await expect(service.cancel(10, user())).rejects.toThrow(ForbiddenException);
  });

  it('lets an approver cancel someone else request', async () => {
    const { service, repo } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ userId: 2 })) } });
    await service.cancel(10, moderator());
    expect(repo.updateIf).toHaveBeenCalled();
  });

  it('refuses to cancel a request that already landed', async () => {
    const { service } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'available' })) } });
    await expect(service.cancel(10, user())).rejects.toThrow(BadRequestException);
  });

  it('reports a missing request as not found', async () => {
    const { service } = makeService({ repo: { findById: vi.fn().mockResolvedValue(undefined) } });
    await expect(service.cancel(10, user())).rejects.toThrow(NotFoundException);
  });

  /** The whole point of widening this: a request that stalled mid-pipeline had no exit at all. */
  it.each(['searching', 'grabbed', 'downloading', 'importing', 'needs_review', 'failed'])('stops a request that is %s', async (status) => {
    const { service, repo } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ status })) } });
    await service.cancel(10, user());
    expect(repo.updateIf).toHaveBeenCalledWith(10, expect.anything(), expect.objectContaining({ status: 'cancelled' }));
  });

  it.each(['rejected', 'cancelled'])('refuses to cancel a request that already settled as %s', async (status) => {
    const { service } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ status })) } });
    await expect(service.cancel(10, user())).rejects.toThrow(BadRequestException);
  });

  it('stops the torrent too, keeping the files the library may already be hardlinked to', async () => {
    const { service, removal } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'downloading' })) } });

    await service.cancel(10, user());

    expect(removal.removeLatestForRequest).toHaveBeenCalledWith(10, false, 'reader');
  });

  it('passes explicit file-deletion consent to the download client', async () => {
    const { service, removal } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'downloading' })) } });

    await service.cancel(10, user(), true);

    expect(removal.removeLatestForRequest).toHaveBeenCalledWith(10, true, 'reader');
  });

  /** A download client that is down must not be the reason a stuck request stays stuck. */
  it('cancels anyway when the download client will not let go, and says so on the row', async () => {
    const { service, repo } = makeService({
      repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'downloading' })) },
      removal: { removeLatestForRequest: vi.fn().mockResolvedValue({ removed: false, error: 'connection refused' }) },
    });

    await service.cancel(10, user());

    expect(repo.updateIf).toHaveBeenCalledWith(10, expect.anything(), expect.objectContaining({ status: 'cancelled' }));
    expect(repo.updateIf).toHaveBeenCalledWith(10, ['cancelled'], { statusReason: expect.stringContaining('connection refused') });
  });

  /** The seed of a request that finished mid-click is not the cancellation's to take. */
  it('leaves the download alone when the request settled before the cancellation landed', async () => {
    const { service, removal } = makeService({
      repo: {
        findById: vi
          .fn()
          .mockResolvedValueOnce(joined({ status: 'downloading' }))
          .mockResolvedValue(joined({ status: 'available' })),
        updateIf: vi.fn().mockResolvedValue(undefined),
      },
    });

    await expect(service.cancel(10, user())).rejects.toMatchObject({
      response: {
        errorCode: 'BOOK_REQUEST_STALE_TRANSITION',
        errorMeta: { action: 'cancel', status: 'available' },
      },
    });
    expect(removal.removeLatestForRequest).not.toHaveBeenCalled();
  });

  it('clears a stale failure reason when the stop went cleanly', async () => {
    const { service, repo } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'failed', statusReason: 'no seeds' })) } });

    await service.cancel(10, user());

    expect(repo.updateIf).toHaveBeenCalledWith(10, expect.anything(), expect.objectContaining({ statusReason: null }));
  });
});

describe('BookRequestService.cancelDownload', () => {
  it('stops only the active transfer and leaves the request approved for another release', async () => {
    const { service, repo, removal, gateway } = makeService({
      repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'downloading' })) },
    });

    await service.cancelDownload(10, 11, user());

    expect(removal.removeAttempt).toHaveBeenCalledWith(10, 11, false, 'reader');
    expect(repo.updateIf).toHaveBeenCalledWith(10, ['grabbed', 'downloading'], { status: 'approved', statusReason: null });
    expect(repo.updateIf).not.toHaveBeenCalledWith(10, expect.anything(), expect.objectContaining({ status: 'cancelled' }));
    expect(gateway.emitChanged).toHaveBeenCalled();
  });

  it('passes explicit file-deletion consent when cancelling one transfer', async () => {
    const { service, removal } = makeService({
      repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'downloading' })) },
    });

    await service.cancelDownload(10, 11, user(), true);

    expect(removal.removeAttempt).toHaveBeenCalledWith(10, 11, true, 'reader');
  });

  it('refuses someone who cannot drive the request', async () => {
    const { service, removal } = makeService({
      repo: { findById: vi.fn().mockResolvedValue(joined({ userId: 2, status: 'downloading' })) },
    });

    await expect(service.cancelDownload(10, 11, user())).rejects.toThrow(ForbiddenException);
    expect(removal.removeAttempt).not.toHaveBeenCalled();
  });

  it('refuses an attempt from another request', async () => {
    const { service, removal } = makeService({
      repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'downloading' })) },
      downloads: { findById: vi.fn().mockResolvedValue({ id: 11, requestId: 99, status: 'downloading' }) },
    });

    await expect(service.cancelDownload(10, 11, user())).rejects.toThrow(NotFoundException);
    expect(removal.removeAttempt).not.toHaveBeenCalled();
  });

  it('does not cancel a transfer that has already completed', async () => {
    const { service, removal } = makeService({
      repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'importing' })) },
      downloads: { findById: vi.fn().mockResolvedValue({ id: 11, requestId: 10, status: 'completed' }) },
    });

    await expect(service.cancelDownload(10, 11, user())).rejects.toThrow(BadRequestException);
    expect(removal.removeAttempt).not.toHaveBeenCalled();
  });

  it('does not report a cancellation when completion wins the detach race', async () => {
    const { service, repo } = makeService({
      repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'downloading' })) },
      removal: { removeAttempt: vi.fn().mockResolvedValue(false) },
    });

    await expect(service.cancelDownload(10, 11, user())).rejects.toThrow('The download finished before it could be cancelled');
    expect(repo.updateIf).not.toHaveBeenCalled();
  });
});

describe('BookRequestService.setLanguage', () => {
  it('lets the owner change what language the request asks for', async () => {
    const { service, repo } = makeService();
    await service.setLanguage(10, 'en', user());
    expect(repo.updateIf).toHaveBeenCalledWith(10, expect.anything(), { language: 'en', languageUnknown: false });
  });

  /**
   * The reason this exists. A provider states "spa" where a request compares "es", so storing it
   * as given would hard-filter out every Spanish release for a request asking for Spanish.
   */
  it.each([
    ['spa', 'es'],
    ['English', 'en'],
    ['EN', 'en'],
    ['fre', 'fr'],
    ['en-GB', 'en'],
  ])('normalises %s to %s', async (given, stored) => {
    const { service, repo } = makeService();
    await service.setLanguage(10, given, user());
    expect(repo.updateIf).toHaveBeenCalledWith(10, expect.anything(), { language: stored, languageUnknown: false });
  });

  it('clears the language so any edition matches again', async () => {
    const { service, repo } = makeService();
    await service.setLanguage(10, null, user());
    expect(repo.updateIf).toHaveBeenCalledWith(10, expect.anything(), { language: null, languageUnknown: false });
  });

  it('refuses a language nothing could ever be matched against', async () => {
    const { service } = makeService();
    await expect(service.setLanguage(10, 'klingon', user())).rejects.toThrow(BadRequestException);
  });

  it.each(['eee', 'und', 'XXX'])('refuses the junk code %s rather than storing a language it does not name', async (given) => {
    const { service, repo } = makeService();
    await expect(service.setLanguage(10, given, user())).rejects.toThrow(BadRequestException);
    expect(repo.updateIf).not.toHaveBeenCalled();
  });

  it('refuses a stranger', async () => {
    const { service } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ userId: 2 })) } });
    await expect(service.setLanguage(10, 'en', user())).rejects.toThrow(ForbiddenException);
  });

  it('lets an approver correct someone else request', async () => {
    const { service, repo } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ userId: 2 })) } });
    await service.setLanguage(10, 'en', moderator());
    expect(repo.updateIf).toHaveBeenCalledWith(10, expect.anything(), { language: 'en', languageUnknown: false });
  });

  it('refuses once the book has been filed', async () => {
    const { service } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'available' })) } });
    await expect(service.setLanguage(10, 'en', user())).rejects.toThrow(BadRequestException);
  });

  /** A failed request re-searched in the right language is the case worth having this for. */
  it.each(['pending', 'approved', 'searching', 'failed', 'needs_review'])('can still be changed while %s', async (status) => {
    const { service, repo } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ status })) } });
    await service.setLanguage(10, 'en', user());
    expect(repo.updateIf).toHaveBeenCalledWith(10, expect.anything(), { language: 'en', languageUnknown: false });
  });

  it('reports a missing request as not found', async () => {
    const { service } = makeService({ repo: { findById: vi.fn().mockResolvedValue(undefined) } });
    await expect(service.setLanguage(10, 'en', user())).rejects.toThrow(NotFoundException);
  });
});

describe('BookRequestService.dismiss', () => {
  it.each(['rejected', 'cancelled', 'available', 'failed'])('hides a %s request from the caller only', async (status) => {
    const { service, repo } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ status })) } });

    await service.dismiss(10, user());

    expect(repo.dismissIf).toHaveBeenCalledWith(10, 1, expect.arrayContaining([status]));
    expect(repo.updateIf).not.toHaveBeenCalled();
  });

  it('refuses to sweep away work that is still running', async () => {
    const { service } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'downloading' })) } });
    await expect(service.dismiss(10, user())).rejects.toThrow(BadRequestException);
  });

  it('refuses someone with no business seeing the request', async () => {
    const { service } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ userId: 2, status: 'available' })) } });
    await expect(service.dismiss(10, user())).rejects.toThrow(ForbiddenException);
  });

  it('brings a hidden request back', async () => {
    const { service, repo } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'available' })) } });

    await service.restore(10, user());

    expect(repo.restore).toHaveBeenCalledWith(10, 1);
  });
});

describe('BookRequestService.remove', () => {
  const approver = user({ permissions: [Permission.BookRequestAccess, Permission.ManageBookRequests] });

  it.each(['rejected', 'cancelled', 'available', 'failed'])('deletes a %s request', async (status) => {
    const { service, repo } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ status })) } });

    await service.remove(10, approver);

    expect(repo.remove).toHaveBeenCalledWith(10, expect.arrayContaining([status]));
  });

  it('refuses a requester who is not a moderator', async () => {
    const { service } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'available' })) } });
    await expect(service.remove(10, user())).rejects.toThrow(ForbiddenException);
  });

  it('refuses a request that is still being worked on', async () => {
    const { service } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'downloading' })) } });
    await expect(service.remove(10, approver)).rejects.toThrow(BadRequestException);
  });

  /** The download row cascades away with the request, so the torrent must go first or not at all. */
  it('takes the seeding torrent out of the client before deleting the row', async () => {
    const { service, repo, removal } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'available' })) } });

    await service.remove(10, approver);

    expect(removal.removeLatestForRequest).toHaveBeenCalledWith(10, false, 'reader');
    expect(repo.remove).toHaveBeenCalled();
  });

  it('passes explicit file-deletion consent before deleting the request', async () => {
    const { service, removal } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'available' })) } });

    await service.remove(10, approver, true);

    expect(removal.removeLatestForRequest).toHaveBeenCalledWith(10, true, 'reader');
  });

  it('keeps the row when the torrent could not be removed, rather than orphaning it', async () => {
    const { service, repo } = makeService({
      repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'available' })) },
      removal: { removeLatestForRequest: vi.fn().mockResolvedValue({ removed: false, error: 'connection refused' }) },
    });

    await expect(service.remove(10, approver)).rejects.toThrow(BadRequestException);
    expect(repo.remove).not.toHaveBeenCalled();
  });

  it('reserves a failed request before detaching so a concurrent retry cannot be stopped', async () => {
    const order: string[] = [];
    const { service, repo, removal } = makeService({
      repo: {
        findById: vi.fn().mockResolvedValue(joined({ status: 'failed' })),
        updateIf: vi.fn().mockImplementation(() => {
          order.push('reserve');
          return Promise.resolve(row({ status: 'cancelled' }));
        }),
      },
      removal: {
        removeLatestForRequest: vi.fn().mockImplementation(() => {
          order.push('detach');
          return Promise.resolve({ removed: true, error: null });
        }),
      },
    });

    await service.remove(10, approver);

    expect(order).toEqual(['reserve', 'detach']);
    expect(repo.updateIf).toHaveBeenCalledWith(10, ['failed'], { status: 'cancelled' });
    expect(removal.removeLatestForRequest).toHaveBeenCalled();
  });

  it('releases the failed-request reservation when the client refuses removal', async () => {
    const { service, repo } = makeService({
      repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'failed' })) },
      removal: { removeLatestForRequest: vi.fn().mockResolvedValue({ removed: false, error: 'connection refused' }) },
    });

    await expect(service.remove(10, approver)).rejects.toThrow(BadRequestException);

    expect(repo.updateIf).toHaveBeenNthCalledWith(1, 10, ['failed'], { status: 'cancelled' });
    expect(repo.updateIf).toHaveBeenNthCalledWith(2, 10, ['cancelled'], { status: 'failed' });
    expect(repo.remove).not.toHaveBeenCalled();
  });

  it('reports a missing request as not found', async () => {
    const { service } = makeService({ repo: { findById: vi.fn().mockResolvedValue(undefined) } });
    await expect(service.remove(10, approver)).rejects.toThrow(NotFoundException);
  });
});

describe('BookRequestService.approve', () => {
  const approver = user({ permissions: [Permission.BookRequestAccess, Permission.ManageBookRequests] });

  it('approves a pending request and notifies everyone attached', async () => {
    const { service, repo, notifications } = makeService({ repo: { findInterestedUserIds: vi.fn().mockResolvedValue([1, 2]) } });
    await service.approve(10, { targetLibraryId: 5 }, approver);

    expect(repo.updateIf).toHaveBeenCalledWith(10, expect.anything(), expect.objectContaining({ status: 'approved', decidedByUserId: 1 }));
    const approvals = notifications.notify.mock.calls.filter(([p]) => p.type === NotificationType.BookRequestApproved);
    expect(approvals.map(([p]) => p.scope)).toEqual([
      { kind: 'user', userId: 1 },
      { kind: 'user', userId: 2 },
    ]);
  });

  it('refuses to approve anything that is not pending', async () => {
    const { service } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'approved' })) } });
    await expect(service.approve(10, {}, approver)).rejects.toThrow(BadRequestException);
  });

  it('lets the approver reroute to a library they can reach', async () => {
    const { service, repo } = makeService();
    await service.approve(10, { targetLibraryId: 5 }, approver);
    expect(repo.updateIf).toHaveBeenCalledWith(10, expect.anything(), expect.objectContaining({ targetLibraryId: 5 }));
  });

  it('refuses a reroute to a library the approver cannot reach', async () => {
    const { service, repo, libraryService } = makeService();
    libraryService.verifyAccess.mockRejectedValue(new ForbiddenException('No access to this library'));
    await expect(service.approve(10, { targetLibraryId: 5 }, approver)).rejects.toThrow(ForbiddenException);
    expect(repo.updateIf).not.toHaveBeenCalled();
  });

  it.each([{}, { targetLibraryId: 3 }, { targetLibraryId: 3, targetFolderId: 8 }])(
    'accepts the saved private destination without a reroute for %j',
    async (decision) => {
      const { service, repo, libraryService } = makeService({
        repo: { findById: vi.fn().mockResolvedValue(joined({ userId: 2, targetLibraryId: 3, targetFolderId: 8 })) },
      });
      await service.approve(10, decision, approver);
      expect(libraryService.verifyAccess).not.toHaveBeenCalled();
      expect(repo.folderBelongsToLibrary).toHaveBeenCalledWith(8, 3);
      expect(repo.updateIf).toHaveBeenCalledWith(10, expect.anything(), expect.objectContaining({ targetLibraryId: 3, targetFolderId: 8 }));
    },
  );

  it.each([{ targetFolderId: 9 }, { targetLibraryId: 3, targetFolderId: 9 }])(
    'requires access before changing a folder inside a private library for %j',
    async (decision) => {
      const { service, repo, libraryService } = makeService({
        repo: { findById: vi.fn().mockResolvedValue(joined({ targetLibraryId: 3, targetFolderId: 8 })) },
      });
      libraryService.verifyAccess.mockRejectedValue(new ForbiddenException());
      await expect(service.approve(10, decision, approver)).rejects.toThrow(ForbiddenException);
      expect(libraryService.verifyAccess).toHaveBeenCalledWith(approver, 3);
      expect(repo.folderBelongsToLibrary).not.toHaveBeenCalled();
      expect(repo.updateIf).not.toHaveBeenCalled();
    },
  );

  it('keeps the requester chosen library when the approver does not reroute', async () => {
    const { service, repo } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ targetLibraryId: 3 })) } });
    await service.approve(10, {}, approver);
    expect(repo.updateIf).toHaveBeenCalledWith(10, expect.anything(), expect.objectContaining({ targetLibraryId: 3 }));
  });

  it('refuses a folder that belongs to a different library', async () => {
    const { service, repo } = makeService({ repo: { folderBelongsToLibrary: vi.fn().mockResolvedValue(false) } });
    await expect(service.approve(10, { targetLibraryId: 5, targetFolderId: 8 }, approver)).rejects.toThrow(BadRequestException);
    expect(repo.updateIf).not.toHaveBeenCalled();
  });

  it('refuses to approve a request with nowhere to file the book', async () => {
    const { service, repo } = makeService();
    await expect(service.approve(10, {}, approver)).rejects.toThrow(BadRequestException);
    await expect(service.approve(10, { targetFolderId: 8 }, approver)).rejects.toThrow(BadRequestException);
    expect(repo.updateIf).not.toHaveBeenCalled();
  });

  /** Requests made before a default was set carry none, and the approver should not retype one. */
  it('falls back to the instance default for a request that names nowhere', async () => {
    const { service, repo, automationSettings } = makeService({
      automationSettings: { resolveDestinationFor: vi.fn().mockResolvedValue({ libraryId: 7, folderId: 21 }) },
    });

    await service.approve(10, {}, approver);

    expect(automationSettings.resolveDestinationFor).toHaveBeenCalledWith('ebook');
    expect(repo.updateIf).toHaveBeenCalledWith(10, expect.anything(), expect.objectContaining({ targetLibraryId: 7, targetFolderId: 21 }));
  });

  it('keeps what the approver picked over the instance default', async () => {
    const { service, repo, automationSettings } = makeService({
      automationSettings: { resolveDestinationFor: vi.fn().mockResolvedValue({ libraryId: 7, folderId: 21 }) },
    });

    await service.approve(10, { targetLibraryId: 5 }, approver);

    expect(automationSettings.resolveDestinationFor).not.toHaveBeenCalled();
    expect(repo.updateIf).toHaveBeenCalledWith(10, expect.anything(), expect.objectContaining({ targetLibraryId: 5 }));
  });

  /**
   * The stored folder belongs to the stored library. Rerouting with no folder named used to carry
   * it along and be refused as not part of the new library, with nothing the approver could send
   * to clear it.
   */
  it('leaves the old library folder behind when the approver reroutes without naming one', async () => {
    const { service, repo } = makeService({
      repo: {
        findById: vi.fn().mockResolvedValue(joined({ targetLibraryId: 3, targetFolderId: 8 })),
        folderBelongsToLibrary: vi.fn().mockResolvedValue(false),
      },
    });
    await service.approve(10, { targetLibraryId: 5 }, approver);
    expect(repo.folderBelongsToLibrary).not.toHaveBeenCalled();
    expect(repo.updateIf).toHaveBeenCalledWith(10, expect.anything(), expect.objectContaining({ targetLibraryId: 5, targetFolderId: null }));
  });

  it('uses the default folder when the approver reroutes to the default library without naming one', async () => {
    const defaultFolderIn = vi.fn().mockResolvedValue(21);
    const { service, repo } = makeService({
      repo: { findById: vi.fn().mockResolvedValue(joined({ targetLibraryId: 3, targetFolderId: 8 })) },
      automationSettings: { defaultFolderIn },
    });
    await service.approve(10, { targetLibraryId: 7 }, approver);
    expect(defaultFolderIn).toHaveBeenCalledWith('ebook', 7);
    expect(repo.updateIf).toHaveBeenCalledWith(10, expect.anything(), expect.objectContaining({ targetLibraryId: 7, targetFolderId: 21 }));
  });

  it('fills the default folder into a stored library that never had a folder', async () => {
    const { service, repo } = makeService({
      repo: { findById: vi.fn().mockResolvedValue(joined({ targetLibraryId: 7, targetFolderId: null })) },
      automationSettings: { defaultFolderIn: vi.fn().mockResolvedValue(21) },
    });
    await service.approve(10, {}, approver);
    expect(repo.updateIf).toHaveBeenCalledWith(10, expect.anything(), expect.objectContaining({ targetLibraryId: 7, targetFolderId: 21 }));
  });

  it('keeps the folder the approver names over the default folder', async () => {
    const defaultFolderIn = vi.fn().mockResolvedValue(21);
    const { service, repo } = makeService({ automationSettings: { defaultFolderIn } });
    await service.approve(10, { targetLibraryId: 7, targetFolderId: 20 }, approver);
    expect(defaultFolderIn).not.toHaveBeenCalled();
    expect(repo.updateIf).toHaveBeenCalledWith(10, expect.anything(), expect.objectContaining({ targetLibraryId: 7, targetFolderId: 20 }));
  });

  it('keeps the stored folder over the default folder when the approver does not reroute', async () => {
    const defaultFolderIn = vi.fn().mockResolvedValue(21);
    const { service, repo } = makeService({
      repo: { findById: vi.fn().mockResolvedValue(joined({ targetLibraryId: 7, targetFolderId: 8 })) },
      automationSettings: { defaultFolderIn },
    });
    await service.approve(10, {}, approver);
    expect(defaultFolderIn).not.toHaveBeenCalled();
    expect(repo.updateIf).toHaveBeenCalledWith(10, expect.anything(), expect.objectContaining({ targetLibraryId: 7, targetFolderId: 8 }));
  });

  it('still refuses a named folder that does not belong to the library the approver rerouted to', async () => {
    const { service, repo } = makeService({
      repo: {
        findById: vi.fn().mockResolvedValue(joined({ targetLibraryId: 3, targetFolderId: 8 })),
        folderBelongsToLibrary: vi.fn().mockResolvedValue(false),
      },
    });
    await expect(service.approve(10, { targetLibraryId: 5, targetFolderId: 8 }, approver)).rejects.toThrow(BadRequestException);
    expect(repo.updateIf).not.toHaveBeenCalled();
  });

  it('keeps the stored folder when the approver names the same library', async () => {
    const { service, repo } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ targetLibraryId: 3, targetFolderId: 8 })) } });
    await service.approve(10, { targetLibraryId: 3 }, approver);
    expect(repo.updateIf).toHaveBeenCalledWith(10, expect.anything(), expect.objectContaining({ targetLibraryId: 3, targetFolderId: 8 }));
  });

  it('keeps a folder that does belong to the destination library', async () => {
    const { service, repo } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ targetLibraryId: 3, targetFolderId: 8 })) } });
    await service.approve(10, {}, approver);
    expect(repo.folderBelongsToLibrary).toHaveBeenCalledWith(8, 3);
    expect(repo.updateIf).toHaveBeenCalledWith(10, expect.anything(), expect.objectContaining({ targetFolderId: 8 }));
  });
});

describe('BookRequestService.reject', () => {
  const approver = user({ permissions: [Permission.BookRequestAccess, Permission.ManageBookRequests] });

  it('rejects a pending request and carries the reason into the notification', async () => {
    const { service, repo, notifications } = makeService();
    await service.reject(10, { decisionNote: 'Already on order' }, approver);

    expect(repo.updateIf).toHaveBeenCalledWith(
      10,
      expect.anything(),
      expect.objectContaining({ status: 'rejected', decisionNote: 'Already on order' }),
    );
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        type: NotificationType.BookRequestRejected,
        message: expect.stringContaining('Already on order'),
        actionUrl: '/requests/10?tab=mine',
        meta: expect.objectContaining({ requestId: 10, bookTitle: expect.any(String), note: 'Already on order' }),
      }),
    );
  });

  it('refuses to reject anything that is not pending', async () => {
    const { service } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'cancelled' })) } });
    await expect(service.reject(10, {}, approver)).rejects.toThrow(BadRequestException);
  });
});

/**
 * Every refusal `submit` raises is a sentence this application wrote about a rule this instance
 * applies, which makes it copy a translator has to be able to reach. Without a code the form can
 * only repeat the English, and repeating the English in a toast is what these assert against.
 */
describe('BookRequestService.submit refusal codes', () => {
  async function refusal(run: Promise<unknown>): Promise<{ errorCode?: string; errorMeta?: Record<string, unknown> }> {
    await expect(run).rejects.toThrow(HttpException);
    return run.then(
      () => ({}),
      (error: HttpException) => error.getResponse() as { errorCode?: string; errorMeta?: Record<string, unknown> },
    );
  }

  const selfFulfiller = user({ permissions: [Permission.BookRequestAccess, Permission.BookRequestSelfFulfill] });

  it('codes a blank title', async () => {
    const { service } = makeService();
    const body = await refusal(service.submit({ ...dto, title: '   ' }, user()));
    expect(body.errorCode).toBe('SUBMIT_TITLE_REQUIRED');
  });

  it('codes self-fulfilment asked for without the permission', async () => {
    const { service } = makeService();
    const body = await refusal(service.submit({ ...dto, selfServe: true }, user()));
    expect(body.errorCode).toBe('SUBMIT_SELF_FULFIL_FORBIDDEN');
  });

  it('codes a requester named by a caller who may not name one', async () => {
    const { service } = makeService({ actingUser: user({ id: 42 }) });
    const body = await refusal(service.submit({ ...dto, userId: 42 }, user()));
    expect(body.errorCode).toBe('SUBMIT_ON_BEHALF_FORBIDDEN');
  });

  it('codes a requester that cannot be resolved', async () => {
    const { service } = makeService({ actingUser: null });
    const body = await refusal(service.submit({ ...dto, userId: 999 }, moderator()));
    expect(body.errorCode).toBe('SUBMIT_ON_BEHALF_UNKNOWN_USER');
  });

  it('codes a destination library the caller cannot reach', async () => {
    const { service, libraryService } = makeService();
    libraryService.verifyAccess.mockRejectedValue(new ForbiddenException('No access to this library'));

    const body = await refusal(service.submit({ ...dto, targetLibraryId: 9 }, user()));
    expect(body.errorCode).toBe('SUBMIT_LIBRARY_FORBIDDEN');
  });

  it('codes a folder named with no library to sit in', async () => {
    const { service } = makeService();
    const body = await refusal(service.submit({ ...dto, targetFolderId: 4 }, user()));
    expect(body.errorCode).toBe('SUBMIT_FOLDER_NEEDS_LIBRARY');
  });

  it('codes a folder belonging to some other library', async () => {
    const { service } = makeService({ repo: { folderBelongsToLibrary: vi.fn().mockResolvedValue(false) } });
    const body = await refusal(service.submit({ ...dto, targetLibraryId: 5, targetFolderId: 4 }, user()));
    expect(body.errorCode).toBe('SUBMIT_FOLDER_NOT_IN_LIBRARY');
  });

  it('codes an instance default a self-server cannot reach', async () => {
    const { service, libraryService } = makeService({
      automationSettings: { resolveDestinationFor: vi.fn().mockResolvedValue({ libraryId: 9, folderId: null }) },
    });
    libraryService.findAccessibleLibraryIds.mockResolvedValue([1, 2]);

    const body = await refusal(service.submit({ ...dto, selfServe: true }, selfFulfiller));
    expect(body.errorCode).toBe('SUBMIT_DEFAULT_LIBRARY_UNREACHABLE');
  });

  it('codes a settled-on-create request with nowhere to file', async () => {
    const { service } = makeService();
    const autoApprover = user({ permissions: [Permission.BookRequestAccess, Permission.BookRequestAutoApprove] });

    const body = await refusal(service.submit(dto, autoApprover));
    expect(body.errorCode).toBe('SUBMIT_DESTINATION_REQUIRED');
  });

  /** The number is a message parameter rather than part of the code, so a translator can place it. */
  it('codes a full self-serve cap and carries the limit', async () => {
    const { service } = makeService({ repo: { createWithinSelfServeCap: vi.fn().mockResolvedValue(null) } });

    const body = await refusal(service.submit({ ...dto, selfServe: true, targetLibraryId: 5 }, selfFulfiller));
    expect(body.errorCode).toBe('SUBMIT_SELF_SERVE_LIMIT');
    expect(body.errorMeta).toEqual({ limit: 10 });
  });
});

describe('BookRequestService.markFulfilled', () => {
  const approver = user({ permissions: [Permission.BookRequestAccess, Permission.ManageBookRequests] });

  it.each(FULFILLABLE_BOOK_REQUEST_STATUSES)('allows an approver to close a %s request', async (status) => {
    const { service, repo } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ status })) } });

    await service.markFulfilled(10, { matchedBookId: 42 }, approver);

    expect(repo.updateIf).toHaveBeenCalledWith(10, expect.anything(), expect.objectContaining({ status: 'available', matchedBookId: 42 }));
  });

  it('closes the request against a book and tells everyone attached', async () => {
    const { service, repo, notifications } = makeService();
    await service.markFulfilled(10, { matchedBookId: 42 }, approver);

    expect(repo.updateIf).toHaveBeenCalledWith(10, expect.anything(), expect.objectContaining({ status: 'available', matchedBookId: 42 }));
    expect(notifications.notify).toHaveBeenCalledWith(
      // `/book/:bookId`, singular: the plural spelling is not a route and 404s from the notification.
      expect.objectContaining({ type: NotificationType.BookRequestAvailable, actionUrl: '/book/42' }),
    );
  });

  /**
   * The approver has the book already, so a transfer still running is work nothing will use. It
   * used to be left in the client with nothing in BookOrbit pointing at it: `failInFlightForRequest`
   * settles the row, but nothing ever told the client to stop.
   */
  it('detaches a live transfer from its client, as cancelling and deleting do', async () => {
    const { service, removal, downloads } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'downloading' })) } });

    await service.markFulfilled(10, { matchedBookId: 42 }, approver);

    expect(removal.removeLatestForRequest).toHaveBeenCalledWith(10, false, 'reader');
    // Only the newest attempt is detached, so an older one still in flight is settled here.
    expect(downloads.failInFlightForRequest).toHaveBeenCalledWith(10, expect.stringContaining('reader'));
  });

  it('records that a download client refused the detach rather than failing the fulfilment', async () => {
    const { service, repo } = makeService({
      repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'downloading' })) },
      removal: { removeLatestForRequest: vi.fn().mockResolvedValue({ removed: false, error: 'connection refused' }) },
    });

    await service.markFulfilled(10, { matchedBookId: 42 }, approver);

    expect(repo.updateIf).toHaveBeenCalledWith(
      10,
      expect.anything(),
      expect.objectContaining({ status: 'available', statusReason: expect.stringContaining('connection refused') }),
    );
  });

  /** Every sibling transition stamps it, and without it who closed a hand-fulfilled request is lost. */
  it('records who closed the request', async () => {
    const { service, repo } = makeService();

    await service.markFulfilled(10, { matchedBookId: 42 }, approver);

    expect(repo.updateIf).toHaveBeenCalledWith(
      10,
      expect.anything(),
      expect.objectContaining({ decidedByUserId: approver.id, decidedAt: expect.any(Date) }),
    );
  });

  it('accepts a Book Dock file as the fulfilment instead', async () => {
    const { service, repo } = makeService();
    await service.markFulfilled(10, { bookDockFileId: 5 }, approver);
    expect(repo.updateIf).toHaveBeenCalledWith(10, expect.anything(), expect.objectContaining({ status: 'available', bookDockFileId: 5 }));
  });

  it('requires something to point at', async () => {
    const { service, repo } = makeService();
    await expect(service.markFulfilled(10, {}, approver)).rejects.toThrow(BadRequestException);
    expect(repo.updateIf).not.toHaveBeenCalled();
  });

  it('refuses a book id that no longer exists', async () => {
    const { service, repo } = makeService({ repo: { bookExists: vi.fn().mockResolvedValue(false) } });
    await expect(service.markFulfilled(10, { matchedBookId: 42 }, approver)).rejects.toThrow(BadRequestException);
    expect(repo.updateIf).not.toHaveBeenCalled();
  });

  it('refuses a Book Dock file id that no longer exists', async () => {
    const { service, repo } = makeService({ repo: { bookDockFileExists: vi.fn().mockResolvedValue(false) } });
    await expect(service.markFulfilled(10, { bookDockFileId: 5 }, approver)).rejects.toThrow(BadRequestException);
    expect(repo.updateIf).not.toHaveBeenCalled();
  });

  it('refuses to fulfil a rejected or cancelled request', async () => {
    for (const status of ['rejected', 'cancelled']) {
      const { service } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ status })) } });
      await expect(service.markFulfilled(10, { matchedBookId: 42 }, approver)).rejects.toThrow(BadRequestException);
    }
  });

  it('refuses to fulfil twice', async () => {
    const { service } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'available' })) } });
    await expect(service.markFulfilled(10, { matchedBookId: 42 }, approver)).rejects.toThrow(BadRequestException);
  });

  /**
   * `ManageBookRequests` says an approver may close a request. It says nothing about which
   * libraries they can read or whose dock items are theirs, and an unscoped id here writes a
   * permanent reference to a resource they could never have opened.
   */
  it('looks the book up only within the libraries the approver can reach', async () => {
    const { service, repo, libraryService } = makeService({ libraryService: { findAccessibleLibraryIds: vi.fn().mockResolvedValue([3, 4]) } });

    await service.markFulfilled(10, { matchedBookId: 42 }, approver);

    expect(repo.bookExists).toHaveBeenCalledExactlyOnceWith(42, [3, 4]);
    expect(libraryService.findAccessibleLibraryIds).toHaveBeenCalled();
  });

  it('refuses a book in a library the approver cannot reach', async () => {
    const { service, repo } = makeService({ repo: { bookExists: vi.fn().mockResolvedValue(false) } });

    await expect(service.markFulfilled(10, { matchedBookId: 42 }, approver)).rejects.toThrow(BadRequestException);
    expect(repo.updateIf).not.toHaveBeenCalled();
  });

  it('looks a superuser up across every library', async () => {
    const { service, repo, libraryService } = makeService();

    await service.markFulfilled(10, { matchedBookId: 42 }, user({ isSuperuser: true }));

    expect(repo.bookExists).toHaveBeenCalledExactlyOnceWith(42, null);
    expect(libraryService.findAccessibleLibraryIds).not.toHaveBeenCalled();
  });

  it('looks a dock file up only among the approver uploads without the dock permission', async () => {
    const { service, repo } = makeService();

    await service.markFulfilled(10, { bookDockFileId: 5 }, approver);

    expect(repo.bookDockFileExists).toHaveBeenCalledExactlyOnceWith(5, approver.id);
  });

  it('looks a dock file up across the whole dock for somebody who manages it', async () => {
    const { service, repo } = makeService();
    const dockManager = user({ permissions: [Permission.BookRequestAccess, Permission.ManageBookRequests, Permission.ManageBookDock] });

    await service.markFulfilled(10, { bookDockFileId: 5 }, dockManager);

    expect(repo.bookDockFileExists).toHaveBeenCalledExactlyOnceWith(5, null);
  });
});

/**
 * The whole client model is "every page answers a broadcast with a fetch", so a transition that
 * commits without one is invisible until something else happens to emit: a queue does not show a
 * new submission, a requester never sees pending become approved, and a second moderator goes on
 * looking at a row somebody already decided. With auto-grab off, approval has no downstream
 * emitter either, so nothing else was ever going to cover for it.
 */
describe('BookRequestService change broadcasts', () => {
  const approver = user({ permissions: [Permission.BookRequestAccess, Permission.ManageBookRequests] });

  it('announces a new submission', async () => {
    const { service, gateway } = makeService({ dedupe: { findActiveRequestFor: vi.fn().mockResolvedValue(null) } });

    await service.submit(dto, user());

    expect(gateway.emitChanged).toHaveBeenCalled();
  });

  it('announces an approval', async () => {
    const { service, gateway } = makeService();

    await service.approve(10, { targetLibraryId: 5 }, approver);

    expect(gateway.emitChanged).toHaveBeenCalled();
  });

  it('announces a rejection', async () => {
    const { service, gateway } = makeService();

    await service.reject(10, { decisionNote: 'Already on order' }, approver);

    expect(gateway.emitChanged).toHaveBeenCalled();
  });

  it('announces a request closed by hand', async () => {
    const { service, gateway } = makeService({ repo: { bookExists: vi.fn().mockResolvedValue(true) } });

    await service.markFulfilled(10, { matchedBookId: 4 }, approver);

    expect(gateway.emitChanged).toHaveBeenCalled();
  });

  /** A transition that never committed is not one to announce; the loser of a race announces nothing. */
  it('says nothing when the transition did not commit', async () => {
    const { service, gateway } = makeService({ repo: { updateIf: vi.fn().mockResolvedValue(undefined) } });

    await expect(service.approve(10, { targetLibraryId: 5 }, approver)).rejects.toThrow();

    expect(gateway.emitChanged).not.toHaveBeenCalled();
  });

  it('announces a committed transition even when notification audience lookup fails afterwards', async () => {
    const { service, gateway } = makeService({ repo: { findInterestedUserIds: vi.fn().mockRejectedValue(new Error('database unavailable')) } });

    await expect(service.reject(10, {}, approver)).rejects.toThrow('database unavailable');

    expect(gateway.emitChanged).toHaveBeenCalledTimes(1);
  });

  it('announces a hand fulfilment even when abandoning its live attempts fails afterwards', async () => {
    const { service, gateway } = makeService({
      repo: { bookExists: vi.fn().mockResolvedValue(true) },
      downloads: { failInFlightForRequest: vi.fn().mockRejectedValue(new Error('database unavailable')) },
    });

    await expect(service.markFulfilled(10, { matchedBookId: 4 }, approver)).rejects.toThrow('database unavailable');

    expect(gateway.emitChanged).toHaveBeenCalledTimes(1);
  });
});

describe('BookRequestService.listAll', () => {
  it('refuses a caller without the manage permission', async () => {
    const { service } = makeService();
    await expect(service.listAll({}, user())).rejects.toThrow(ForbiddenException);
  });

  it('does not scope to the caller for an approver', async () => {
    const { service, repo } = makeService();
    await service.listAll({}, user({ permissions: [Permission.BookRequestAccess, Permission.ManageBookRequests] }));
    expect(repo.findAll).toHaveBeenCalledWith(expect.not.objectContaining({ userId: expect.anything() }));
  });

  it('checks both halves of a pair against the viewer grants in one batch', async () => {
    const lead = { ...joined({ targetLibraryId: 1 }), targetLibraryName: 'Books', visibleCompanionId: 11 };
    const companion = { ...joined({ id: 11, targetLibraryId: 2 }), targetLibraryName: 'Private' };
    const { service, libraryService } = makeService({
      repo: {
        findAll: vi.fn().mockResolvedValue({ items: [lead], total: 1 }),
        findByIds: vi.fn().mockResolvedValue([companion]),
      },
    });
    const page = await service.listAll({ groupPairs: true }, moderator());
    expect(page.items[0]).toMatchObject({ targetLibraryName: 'Books', companion: { targetLibraryId: 2, targetLibraryName: null } });
    expect(libraryService.findAccessibleLibraryIds).toHaveBeenCalledTimes(1);
  });

  it('passes the exact requester filter to the repository', async () => {
    const { service, repo } = makeService();
    await service.listAll({ requesterUserId: 42 }, user({ permissions: [Permission.BookRequestAccess, Permission.ManageBookRequests] }));
    expect(repo.findAll).toHaveBeenCalledWith(expect.objectContaining({ requesterUserId: 42 }));
  });

  it('returns the bounded requester options from the repository', async () => {
    const options = [{ userId: 42, username: 'reader', name: 'Reader' }];
    const { service, repo } = makeService({ repo: { findRequesterOptions: vi.fn().mockResolvedValue(options) } });

    await expect(service.listRequesterOptions({})).resolves.toEqual(options);
    expect(repo.findRequesterOptions).toHaveBeenCalledExactlyOnceWith(null);
  });

  it('passes a requester search through to the repository', async () => {
    const { service, repo } = makeService();

    await service.listRequesterOptions({ search: 'ada' });

    expect(repo.findRequesterOptions).toHaveBeenCalledExactlyOnceWith('ada');
  });
});

describe('BookRequestService.listMine', () => {
  it('always scopes to the caller', async () => {
    const { service, repo } = makeService();
    await service.listMine({}, user({ permissions: [Permission.BookRequestAccess, Permission.ManageBookRequests] }));
    expect(repo.findAll).toHaveBeenCalledWith(expect.objectContaining({ userId: 1 }));
  });
});

describe('BookRequestService.getOne', () => {
  it('lets the owner read their request', async () => {
    const { service } = makeService();
    await expect(service.getOne(10, user())).resolves.toMatchObject({ id: 10 });
  });

  it('lets a subscriber read it', async () => {
    const { service } = makeService({
      repo: { findById: vi.fn().mockResolvedValue(joined({ userId: 2 })), isSubscriber: vi.fn().mockResolvedValue(true) },
    });
    await expect(service.getOne(10, user())).resolves.toMatchObject({ id: 10 });
  });

  /** Whoever is driving the work can read it, without depending on the subscription that came with it. */
  it('lets the fulfiller read a request somebody else asked for, unsubscribed', async () => {
    const { service } = makeService({
      repo: { findById: vi.fn().mockResolvedValue(joined({ userId: 2, fulfillerUserId: 1 })), isSubscriber: vi.fn().mockResolvedValue(false) },
    });
    const fulfiller = user({ permissions: [Permission.BookRequestAccess, Permission.BookRequestSelfFulfill] });

    await expect(service.getOne(10, fulfiller)).resolves.toMatchObject({ id: 10 });
  });

  it('refuses a stranger', async () => {
    const { service } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ userId: 2 })) } });
    await expect(service.getOne(10, user())).rejects.toThrow(ForbiddenException);
  });

  /** The username stays for clients that read it; the display name is beside it, not instead of it. */
  it('names the decider by username and by display name', async () => {
    const decided = { ...joined({ status: 'approved', decidedByUserId: 4 }), decidedByUsername: 'mod', decidedByName: 'Sam Whitfield' };
    const { service } = makeService({ repo: { findById: vi.fn().mockResolvedValue(decided) } });

    await expect(service.getOne(10, user())).resolves.toMatchObject({
      decidedByUserId: 4,
      decidedByUsername: 'mod',
      decidedByName: 'Sam Whitfield',
    });
  });

  it('names no decider on an undecided request', async () => {
    const { service } = makeService();
    await expect(service.getOne(10, user())).resolves.toMatchObject({ decidedByUsername: null, decidedByName: null });
  });
});

/**
 * Two moderators clicking at once, or one clicking while a background sweep is mid-flight. Every
 * transition commits conditionally on the status it read, so exactly one of them lands; the loser
 * is refused with the status the request is actually in rather than being told it succeeded.
 */
describe('BookRequestService lifecycle races', () => {
  const approver = user({ permissions: [Permission.BookRequestAccess, Permission.ManageBookRequests] });

  /** A reject that committed first: the approve must not announce, and must not start automation. */
  it('refuses an approve that lost to a concurrent reject, and starts no automation', async () => {
    const { service, repo, notifications, automation } = makeService({
      repo: {
        findById: vi
          .fn()
          .mockResolvedValueOnce(joined({ status: 'pending', targetLibraryId: 1 }))
          .mockResolvedValue(joined({ status: 'rejected', targetLibraryId: 1 })),
        updateIf: vi.fn().mockResolvedValue(undefined),
      },
    });

    await expect(service.approve(10, {}, approver)).rejects.toMatchObject({
      response: {
        errorCode: 'BOOK_REQUEST_STALE_TRANSITION',
        errorMeta: { action: 'approve', status: 'rejected' },
      },
    });

    expect(repo.updateIf).toHaveBeenCalledTimes(1);
    expect(notifications.notify).not.toHaveBeenCalled();
    expect(automation.considerRequest).not.toHaveBeenCalled();
  });

  it('refuses a reject that lost to a concurrent approve, and tells nobody', async () => {
    const { service, notifications } = makeService({
      repo: {
        findById: vi
          .fn()
          .mockResolvedValueOnce(joined({ status: 'pending' }))
          .mockResolvedValue(joined({ status: 'approved' })),
        updateIf: vi.fn().mockResolvedValue(undefined),
      },
    });

    await expect(service.reject(10, {}, approver)).rejects.toMatchObject({
      response: {
        errorCode: 'BOOK_REQUEST_STALE_TRANSITION',
        errorMeta: { action: 'reject', status: 'approved' },
      },
    });
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  /** The refusal names the status the request is in now, not the one the pre-read guard saw. */
  it('refuses a cancel that lost to a concurrent approve and names the current status', async () => {
    const { service } = makeService({
      repo: {
        findById: vi
          .fn()
          .mockResolvedValueOnce(joined({ status: 'pending' }))
          .mockResolvedValue(joined({ status: 'available' })),
        updateIf: vi.fn().mockResolvedValue(undefined),
      },
    });

    await expect(service.cancel(10, user())).rejects.toMatchObject({
      response: {
        errorCode: 'BOOK_REQUEST_STALE_TRANSITION',
        errorMeta: { action: 'cancel', status: 'available' },
      },
    });
  });

  it('refuses a fulfil that lost to a concurrent one rather than filing the book twice', async () => {
    const { service, notifications } = makeService({
      repo: {
        findById: vi
          .fn()
          .mockResolvedValueOnce(joined({ status: 'downloading' }))
          .mockResolvedValue(joined({ status: 'available' })),
        updateIf: vi.fn().mockResolvedValue(undefined),
      },
    });

    await expect(service.markFulfilled(10, { matchedBookId: 42 }, approver)).rejects.toThrow('This request is already fulfilled');
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  /**
   * A manual fulfilment under a live transfer. The attempt is taken out of the in-flight set with
   * the transition, or the poll loop would go on reporting progress for a request that is filed
   * and would eventually import a second copy of the book.
   */
  it('abandons a live transfer when the request is fulfilled by hand', async () => {
    const { service, downloads } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'downloading' })) } });

    await service.markFulfilled(10, { matchedBookId: 42 }, approver);

    expect(downloads.failInFlightForRequest).toHaveBeenCalledWith(10, expect.stringContaining('reader'));
  });

  it('does not touch the transfer when the fulfil lost its race', async () => {
    const { service, downloads } = makeService({
      repo: {
        findById: vi
          .fn()
          .mockResolvedValueOnce(joined({ status: 'downloading' }))
          .mockResolvedValue(joined({ status: 'cancelled' })),
        updateIf: vi.fn().mockResolvedValue(undefined),
      },
    });

    await expect(service.markFulfilled(10, { matchedBookId: 42 }, approver)).rejects.toThrow(BadRequestException);
    expect(downloads.failInFlightForRequest).not.toHaveBeenCalled();
  });

  it('refuses to hide a request a retry re-grabbed between the check and the write', async () => {
    const { service } = makeService({
      repo: {
        findById: vi
          .fn()
          .mockResolvedValueOnce(joined({ status: 'failed' }))
          .mockResolvedValue(joined({ status: 'grabbed' })),
        dismissIf: vi.fn().mockResolvedValue(false),
      },
    });

    await expect(service.dismiss(10, user())).rejects.toThrow('A request that is grabbed is still being worked on; cancel it instead');
  });

  it('refuses to delete a request a retry re-grabbed between the check and the write', async () => {
    const { service } = makeService({
      repo: {
        findById: vi
          .fn()
          .mockResolvedValueOnce(joined({ status: 'failed' }))
          .mockResolvedValue(joined({ status: 'grabbed' })),
        remove: vi.fn().mockResolvedValue(false),
      },
    });

    await expect(service.remove(10, approver)).rejects.toThrow('A request that is grabbed is still being worked on; cancel it before deleting it');
  });
});

describe('BookRequestService.checkAvailability', () => {
  it('passes null library scope for a superuser so nothing is hidden', async () => {
    const { service, dedupe } = makeService();
    await service.checkAvailability([], user({ isSuperuser: true }));
    expect(dedupe.checkAvailability).toHaveBeenCalledWith([], 1, { libraryIds: null });
  });

  it('scopes an ordinary user to their accessible libraries', async () => {
    const { service, dedupe } = makeService();
    await service.checkAvailability([], user());
    expect(dedupe.checkAvailability).toHaveBeenCalledWith([], 1, {
      libraryIds: [1],
      contentFilters: { includeTagIds: [], excludeTagIds: [], includeGenreIds: [], excludeGenreIds: [] },
    });
  });

  it('hides books the user content filters hide', async () => {
    const { service, dedupe } = makeService();
    const contentFilters = { includeTagIds: [], excludeTagIds: [4], includeGenreIds: [], excludeGenreIds: [] };
    await service.checkAvailability([], user({ contentFilters }));
    expect(dedupe.checkAvailability).toHaveBeenCalledWith([], 1, { libraryIds: [1], contentFilters });
  });
});

describe('BookRequestService.getSummary', () => {
  it('leaves the approver counts at zero for a plain requester', async () => {
    const countForUser = vi.fn().mockResolvedValueOnce(4).mockResolvedValueOnce(9);
    const { service, repo } = makeService({ repo: { countForUser } });
    await expect(service.getSummary(user())).resolves.toEqual({ pending: 0, active: 0, mine: 4, mineTotal: 9, allTotal: 0 });
    expect(countForUser).toHaveBeenNthCalledWith(2, 1, [], true);
    expect(repo.countByStatuses).not.toHaveBeenCalled();
  });

  it('counts the queue for an approver', async () => {
    const countByStatuses = vi.fn().mockResolvedValueOnce(3).mockResolvedValueOnce(5).mockResolvedValueOnce(12);
    const countForUser = vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(4);
    const { service } = makeService({ repo: { countByStatuses, countForUser } });
    await expect(service.getSummary(user({ permissions: [Permission.BookRequestAccess, Permission.ManageBookRequests] }))).resolves.toEqual({
      pending: 3,
      active: 5,
      mine: 1,
      mineTotal: 4,
      allTotal: 12,
    });
    expect(countByStatuses).toHaveBeenNthCalledWith(3, [], 1);
  });

  /**
   * Five counts, two of them over a subquery, asked again by every connected page every time the
   * pipeline broadcasts a change. Keyed on the broadcast rather than a clock, so what comes back is
   * never older than the change that prompted the ask.
   */
  describe('the read behind it', () => {
    it('answers repeat asks between two changes from a single read', async () => {
      const countForUser = vi.fn().mockResolvedValue(4);
      const { service } = makeService({ repo: { countForUser } });

      await service.getSummary(user());
      await service.getSummary(user());

      // `mine` and `mineTotal`, from one load rather than two.
      expect(countForUser).toHaveBeenCalledTimes(2);
    });

    it('reads again once something has changed', async () => {
      const countForUser = vi.fn().mockResolvedValue(4);
      const { service, gateway } = makeService({ repo: { countForUser } });

      await service.getSummary(user());
      gateway.emitChanged();
      await service.getSummary(user());

      expect(countForUser).toHaveBeenCalledTimes(4);
    });

    it("never hands one person another person's counts", async () => {
      const countForUser = vi.fn().mockResolvedValueOnce(4).mockResolvedValueOnce(9).mockResolvedValueOnce(1).mockResolvedValueOnce(2);
      const { service } = makeService({ repo: { countForUser } });

      await expect(service.getSummary(user({ id: 1 }))).resolves.toMatchObject({ mine: 4, mineTotal: 9 });
      await expect(service.getSummary(user({ id: 2 }))).resolves.toMatchObject({ mine: 1, mineTotal: 2 });
    });
  });
});

describe('BookRequestService.approveMany', () => {
  const approver = () => user({ id: 2, permissions: [Permission.BookRequestAccess, Permission.ManageBookRequests] });

  it('approves every id and hands each one to automation', async () => {
    const { service, repo, automation } = makeService({
      repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'pending', targetLibraryId: 1 })) },
    });

    const result = await service.approveMany({ ids: [10, 11] }, approver());

    expect(result.updated).toHaveLength(2);
    expect(result.failed).toEqual([]);
    expect(automation.considerRequest).toHaveBeenCalledTimes(2);
    expect(repo.updateIf).toHaveBeenCalledTimes(2);
  });

  it('reports the rows it could not approve by name instead of failing the whole batch', async () => {
    const { service } = makeService({
      repo: {
        findById: vi
          .fn()
          .mockImplementation((id: number) =>
            Promise.resolve(
              id === 11 ? joined({ id: 11, status: 'available', title: 'Watchers' }) : joined({ status: 'pending', targetLibraryId: 1 }),
            ),
          ),
      },
    });

    const result = await service.approveMany({ ids: [10, 11, 12] }, approver());

    expect(result.updated).toHaveLength(2);
    expect(result.failed).toEqual([
      {
        id: 11,
        title: 'Watchers',
        reason: 'Only a pending request can be approved; this one is available',
        errorCode: 'BOOK_REQUEST_NOT_PENDING',
        errorMeta: { action: 'approve', status: 'available' },
      },
    ]);
  });

  it('collapses a repeated id so one row cannot be approved twice in a batch', async () => {
    const { service, repo } = makeService({
      repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'pending', targetLibraryId: 1 })) },
    });

    const result = await service.approveMany({ ids: [10, 10, 10] }, approver());

    expect(result.updated).toHaveLength(1);
    expect(repo.updateIf).toHaveBeenCalledTimes(1);
  });
});

describe('BookRequestService.dismissMany', () => {
  it('hides every settled row and names the ones still being worked on', async () => {
    const { service, repo } = makeService({
      repo: {
        findById: vi
          .fn()
          .mockImplementation((id: number) =>
            Promise.resolve(id === 11 ? joined({ id: 11, status: 'downloading', title: 'Whistler' }) : joined({ status: 'available' })),
          ),
      },
    });

    const result = await service.dismissMany({ ids: [10, 11] }, user());

    expect(result.updated).toHaveLength(1);
    expect(repo.dismissIf).toHaveBeenCalledTimes(1);
    expect(result.failed).toEqual([
      {
        id: 11,
        title: 'Whistler',
        reason: 'A request that is downloading is still being worked on; cancel it instead',
        errorCode: null,
        errorMeta: null,
      },
    ]);
  });
});

/**
 * The request form has to say where an unpicked request lands, or the requester submits into an
 * empty select with no idea what happens next.
 */
describe('BookRequestService.getDefaultDestinations', () => {
  it('names the library each medium would land in', async () => {
    const { service } = makeService({
      automationSettings: {
        resolveDestinationFor: vi.fn((mediaKind: string) =>
          Promise.resolve(mediaKind === 'audiobook' ? { libraryId: 7, folderId: 21 } : { libraryId: null, folderId: null }),
        ),
      },
    });

    await expect(service.getDefaultDestinations()).resolves.toEqual({
      ebook: { libraryId: null, libraryName: null, folderId: null },
      audiobook: { libraryId: 7, libraryName: 'Audiobooks', folderId: 21 },
      // Retired, but released iOS builds decode it as a required field, so it is always answered empty.
      comic: { libraryId: null, libraryName: null, folderId: null },
    });
  });

  it('reports nothing for a medium with no default', async () => {
    const { service, repo } = makeService();

    await expect(service.getDefaultDestinations()).resolves.toMatchObject({
      ebook: { libraryId: null, libraryName: null, folderId: null },
    });
    expect(repo.findLibraryNames).toHaveBeenCalledWith([]);
  });

  /** One query for all three, not one per medium. */
  it('looks the names up in a single round trip', async () => {
    const { service, repo } = makeService({
      automationSettings: { resolveDestinationFor: vi.fn().mockResolvedValue({ libraryId: 7, folderId: 21 }) },
    });

    await service.getDefaultDestinations();

    expect(repo.findLibraryNames).toHaveBeenCalledTimes(1);
    expect(repo.findLibraryNames).toHaveBeenCalledWith([7, 7]);
  });

  /**
   * The setting is not rewritten when a library is deleted, so a name can come back missing. The
   * destination is still reported: the id is what the server will actually use.
   */
  it('reports a destination whose library name could not be read', async () => {
    const { service } = makeService({
      repo: { findLibraryNames: vi.fn().mockResolvedValue(new Map()) },
      automationSettings: { resolveDestinationFor: vi.fn().mockResolvedValue({ libraryId: 7, folderId: 21 }) },
    });

    await expect(service.getDefaultDestinations()).resolves.toMatchObject({
      ebook: { libraryId: 7, libraryName: null, folderId: 21 },
    });
  });
});

describe('BookRequestService.assertCanFulfil', () => {
  const owner = () => user({ id: 1, permissions: [Permission.BookRequestAccess, Permission.BookRequestSelfFulfill] });

  it('lets a moderator fulfil a request that is not theirs', async () => {
    const { service, repo } = makeService();
    repo.findById.mockResolvedValue(joined({ userId: 99 }));

    await expect(
      service.assertCanFulfil(10, user({ id: 2, permissions: [Permission.BookRequestAccess, Permission.ManageBookRequests] })),
    ).resolves.toBeDefined();
  });

  it('lets a self-server fulfil their own', async () => {
    const { service, repo } = makeService();
    repo.findById.mockResolvedValue(joined({ userId: 1 }));

    await expect(service.assertCanFulfil(10, owner())).resolves.toBeDefined();
  });

  /** The permission is about fulfilling your own work, not about reaching into somebody else's. */
  it('refuses a self-server on a request somebody else owns', async () => {
    const { service, repo } = makeService();
    repo.findById.mockResolvedValue(joined({ userId: 99 }));

    await expect(service.assertCanFulfil(10, owner())).rejects.toThrow(ForbiddenException);
  });

  it('refuses an ordinary requester on their own request', async () => {
    const { service, repo } = makeService();
    repo.findById.mockResolvedValue(joined({ userId: 1 }));

    await expect(service.assertCanFulfil(10, user())).rejects.toThrow(ForbiddenException);
  });

  /** A collision hands the row to somebody who is not its requester; the column is what records it. */
  it('lets the self-server who took a request on fulfil it, though it names another requester', async () => {
    const { service, repo } = makeService();
    repo.findById.mockResolvedValue(joined({ userId: 99, selfServe: true, fulfillerUserId: 1 }));

    await expect(service.assertCanFulfil(10, owner())).resolves.toBeDefined();
  });

  /** And the requester it was taken off is no longer the one driving it. */
  it('refuses the original requester once somebody else has taken their request on', async () => {
    const { service, repo } = makeService();
    repo.findById.mockResolvedValue(joined({ userId: 1, selfServe: true, fulfillerUserId: 99 }));

    await expect(service.assertCanFulfil(10, owner())).rejects.toThrow(ForbiddenException);
  });

  it('404s a request that is not there rather than reporting it as forbidden', async () => {
    const { service, repo } = makeService();
    repo.findById.mockResolvedValue(undefined);

    await expect(service.assertCanFulfil(10, owner())).rejects.toThrow(NotFoundException);
  });
});

describe('BookRequestService with a request for the retired comic medium', () => {
  /** It still loads and can be closed, but nothing may send it looking for a release. */
  it('refuses to approve it, leaving the request untouched', async () => {
    const { service, repo, automation } = makeService();
    repo.findById.mockResolvedValue(joined({ mediaKind: 'comic', targetLibraryId: 3 }));

    await expect(service.approve(10, {}, moderator())).rejects.toThrow('Comic requests are no longer supported');
    expect(repo.updateIf).not.toHaveBeenCalled();
    expect(automation.considerRequest).not.toHaveBeenCalled();
  });

  it('still lets it be rejected', async () => {
    const { service, repo } = makeService();
    repo.findById.mockResolvedValue(joined({ mediaKind: 'comic' }));

    await service.reject(10, {}, moderator());

    expect(repo.updateIf).toHaveBeenCalledWith(10, ['pending'], expect.objectContaining({ status: 'rejected' }));
  });
});

describe('BookRequestService.submitPair', () => {
  const pairDto = {
    title: 'Dune',
    authors: ['Frank Herbert'],
    ebook: { targetLibraryId: 3 },
    audiobook: { targetLibraryId: 3, coverUrl: 'https://covers.example/dune-square.jpg', preferredFormats: ['m4b'] },
  };

  /** The repository answers a pair insert the way the real one does: both rows, already linked. */
  function pairRows(overrides: { ebook?: Record<string, unknown>; audiobook?: Record<string, unknown> } = {}) {
    const ebook = row({ id: 10, mediaKind: 'ebook', companionRequestId: 11, ...overrides.ebook });
    const audiobook = row({ id: 11, mediaKind: 'audiobook', companionRequestId: 10, ...overrides.audiobook });
    return { ebook, audiobook };
  }

  function findByIdFor(rows: Array<ReturnType<typeof row>>) {
    return vi.fn().mockImplementation((id: number) => {
      const found = rows.find((candidate) => candidate.id === id);
      return Promise.resolve(found ? { ...joined(), request: found } : undefined);
    });
  }

  it('creates both halves in one insert, each carrying its own medium, destination and formats', async () => {
    const { ebook, audiobook } = pairRows();
    const { service, repo } = makeService({
      repo: { createPair: vi.fn().mockResolvedValue([ebook, audiobook]), findById: findByIdFor([ebook, audiobook]) },
    });

    const result = await service.submitPair(pairDto, user());

    expect(repo.createPair).toHaveBeenCalledTimes(1);
    const [entries, cap] = repo.createPair.mock.calls[0] as [Array<{ data: Record<string, unknown>; aliasKeys: string[] }>, unknown];
    expect(entries.map((entry) => entry.data.mediaKind)).toEqual(['ebook', 'audiobook']);
    expect(entries[0]!.data).toMatchObject({
      status: 'pending',
      targetLibraryId: 3,
      dedupeKey: 'work:dune:frankherbert:ebook',
      preferredFormats: [],
    });
    expect(entries[1]!.data).toMatchObject({
      status: 'pending',
      dedupeKey: 'work:dune:frankherbert:audiobook',
      coverUrl: 'https://covers.example/dune-square.jpg',
      preferredFormats: ['m4b'],
    });
    expect(cap).toBeNull();
    expect(repo.createPair).toHaveBeenCalledWith(expect.any(Array), null);
    expect(result.ebook.request.companionRequestId).toBe(11);
    expect(result.audiobook.request.companionRequestId).toBe(10);
    expect(result.ebook.subscribed).toBe(false);
  });

  it('asks for each half the default folder of its own medium', async () => {
    const defaultFolderIn = vi.fn().mockImplementation((mediaKind: string) => Promise.resolve(mediaKind === 'ebook' ? 21 : 22));
    const { ebook, audiobook } = pairRows();
    const { service, repo } = makeService({
      repo: { createPair: vi.fn().mockResolvedValue([ebook, audiobook]), findById: findByIdFor([ebook, audiobook]) },
      automationSettings: { defaultFolderIn },
    });

    await service.submitPair(pairDto, user());

    const [entries] = repo.createPair.mock.calls[0] as [Array<{ data: Record<string, unknown> }>];
    expect(entries.map((entry) => entry.data.targetFolderId)).toEqual([21, 22]);
    expect(defaultFolderIn).toHaveBeenCalledWith('ebook', 3);
    expect(defaultFolderIn).toHaveBeenCalledWith('audiobook', 3);
  });

  it('tells the approvers once, naming both media, rather than once per half', async () => {
    const { ebook, audiobook } = pairRows();
    const { service, notifications } = makeService({
      repo: { createPair: vi.fn().mockResolvedValue([ebook, audiobook]), findById: findByIdFor([ebook, audiobook]) },
    });

    await service.submitPair(pairDto, user());

    const submitted = notifications.notify.mock.calls.filter(([payload]) => payload.type === NotificationType.BookRequestSubmitted);
    expect(submitted).toHaveLength(1);
    expect(submitted[0]![0]).toMatchObject({ message: 'Reader requested "Dune" as an ebook and an audiobook', meta: { requestId: 10 } });
  });

  it('joins a half somebody already asked for, creates the other, and links the two', async () => {
    const existingEbook = row({ id: 7, userId: 2, mediaKind: 'ebook' });
    const created = row({ id: 11, mediaKind: 'audiobook' });
    const findActiveRequestFor = vi
      .fn()
      .mockImplementation((work: { mediaKind: string }) => Promise.resolve(work.mediaKind === 'ebook' ? existingEbook : undefined));
    const { service, repo } = makeService({
      dedupe: { findActiveRequestFor },
      repo: {
        createPair: vi.fn().mockResolvedValue([created]),
        linkCompanions: vi.fn().mockResolvedValue(true),
        findById: findByIdFor([existingEbook, created]),
      },
    });

    const result = await service.submitPair(pairDto, user());

    expect(repo.createPair).toHaveBeenCalledWith([expect.objectContaining({ data: expect.objectContaining({ mediaKind: 'audiobook' }) })], null);
    expect(repo.addSubscriber).toHaveBeenCalledWith(7, 1);
    expect(repo.linkCompanions).toHaveBeenCalledWith(7, 11);
    expect(result.ebook.subscribed).toBe(true);
    expect(result.audiobook.subscribed).toBe(false);
  });

  it('refuses the whole pair before writing either half when one half is refused', async () => {
    const verifyAccess = vi
      .fn()
      .mockImplementation((_userId: number, libraryId: number) =>
        libraryId === 9 ? Promise.reject(new ForbiddenException('No access to that library')) : Promise.resolve(undefined),
      );
    const { service, repo } = makeService({ libraryService: { verifyAccess }, repo: { createPair: vi.fn() } });

    await expect(service.submitPair({ ...pairDto, audiobook: { targetLibraryId: 9 } }, user())).rejects.toMatchObject({
      response: expect.objectContaining({ errorCode: 'SUBMIT_LIBRARY_FORBIDDEN' }),
    });
    expect(repo.createPair).not.toHaveBeenCalled();
    expect(repo.addSubscriber).not.toHaveBeenCalled();
  });

  it('counts both new self-serve halves against the cap in one go, and refuses when they would overrun it', async () => {
    const { service, repo } = makeService({ repo: { createPair: vi.fn().mockResolvedValue(null) } });

    await expect(
      service.submitPair({ ...pairDto, selfServe: true }, user({ permissions: [Permission.BookRequestAccess, Permission.BookRequestSelfFulfill] })),
    ).rejects.toMatchObject({ response: expect.objectContaining({ errorCode: 'SUBMIT_SELF_SERVE_LIMIT' }) });
    expect(repo.createPair).toHaveBeenCalledWith(expect.any(Array), { userId: 1, maxLive: 10, newRows: 2 });
  });

  it('points the half still to come at the book the other half is already on the shelf as', async () => {
    const findOwnedBookFor = vi
      .fn()
      .mockImplementation((work: { mediaKind: string }) => Promise.resolve(work.mediaKind === 'ebook' ? certainCopy(42) : null));
    const { ebook, audiobook } = pairRows({ ebook: { status: 'available', matchedBookId: 42 } });
    const { service, repo } = makeService({
      dedupe: { findOwnedBookFor },
      repo: {
        createPair: vi.fn().mockResolvedValue([ebook, audiobook]),
        findById: findByIdFor([ebook, audiobook]),
        findBookPlacement: vi.fn().mockResolvedValue({
          bookId: 42,
          libraryId: 3,
          libraryFolderId: 4,
          folderPath: '/lib/Dune',
          status: 'present',
          organizationMode: 'book_per_folder',
        }),
      },
    });

    await service.submitPair(
      pairDto,
      user({ contentFilters: { includeTagIds: [], excludeTagIds: [], includeGenreIds: [], excludeGenreIds: [], exemptRequestsFromUserId: 1 } }),
    );

    const [entries] = repo.createPair.mock.calls[0] as [Array<{ data: Record<string, unknown> }>];
    expect(entries[0]!.data).toMatchObject({ status: 'available', matchedBookId: 42, targetBookId: null });
    expect(entries[1]!.data).toMatchObject({ status: 'pending', targetBookId: 42, sourceBookId: 42 });
  });

  it('lands the half still to come in its own library when that is not where the shelved half is, linked to it as its source', async () => {
    const findOwnedBookFor = vi
      .fn()
      .mockImplementation((work: { mediaKind: string }) => Promise.resolve(work.mediaKind === 'ebook' ? certainCopy(42) : null));
    const { ebook, audiobook } = pairRows({ ebook: { status: 'available', matchedBookId: 42 } });
    const { service, repo } = makeService({
      dedupe: { findOwnedBookFor },
      repo: {
        createPair: vi.fn().mockResolvedValue([ebook, audiobook]),
        findById: findByIdFor([ebook, audiobook]),
        findBookPlacement: vi.fn().mockResolvedValue({
          bookId: 42,
          libraryId: 5,
          libraryFolderId: 6,
          folderPath: '/other/Dune',
          status: 'present',
          organizationMode: 'book_per_folder',
        }),
      },
    });

    await service.submitPair(
      pairDto,
      user({ contentFilters: { includeTagIds: [], excludeTagIds: [], includeGenreIds: [], excludeGenreIds: [], exemptRequestsFromUserId: 1 } }),
    );

    const [entries] = repo.createPair.mock.calls[0] as [Array<{ data: Record<string, unknown> }>];
    expect(entries[1]!.data).toMatchObject({ targetBookId: null, sourceBookId: 42 });
  });

  it('plans again after losing an insert race, and joins whichever half the winner claimed', async () => {
    const violation = Object.assign(new Error('duplicate key'), { code: '23505' });
    const winner = row({ id: 7, userId: 2, mediaKind: 'audiobook' });
    const created = row({ id: 10, mediaKind: 'ebook' });
    const findActiveRequestFor = vi
      .fn()
      // First plan: nothing claimed either half.
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      // Second plan: somebody claimed the audiobook in between.
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(winner);
    const createPair = vi.fn().mockRejectedValueOnce(violation).mockResolvedValueOnce([created]);
    const { service, repo } = makeService({
      dedupe: { findActiveRequestFor },
      repo: { createPair, linkCompanions: vi.fn().mockResolvedValue(true), findById: findByIdFor([winner, created]) },
    });

    const result = await service.submitPair(pairDto, user());

    expect(createPair).toHaveBeenCalledTimes(2);
    expect(repo.linkCompanions).toHaveBeenCalledWith(10, 7);
    expect(result.audiobook.subscribed).toBe(true);
  });
});

describe('BookRequestService.submit for a book that is missing a format', () => {
  const folderBook = {
    bookId: 42,
    libraryId: 3,
    libraryFolderId: 4,
    folderPath: '/lib/Dune',
    status: 'present',
    organizationMode: 'book_per_folder',
    allowedFormats: [] as string[],
  };
  const audioOnlyBook = { ...folderBook, allowedFormats: ['m4b', 'mp3'] };

  it("pins the request to the book, landing it in the book's own library and folder, when that library is the default for the medium", async () => {
    const { service, repo } = makeService({
      repo: { findBookPlacement: vi.fn().mockResolvedValue(folderBook), findBookMediaKinds: vi.fn().mockResolvedValue(new Set(['ebook'])) },
      automationSettings: { resolveDestinationFor: vi.fn().mockResolvedValue({ libraryId: 3, folderId: 5 }) },
    });

    await service.submit({ ...dto, mediaKind: 'audiobook', targetBookId: 42, fromBookPage: true }, user({ isSuperuser: true }));

    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({ targetBookId: 42, sourceBookId: 42, targetLibraryId: 3, targetFolderId: 4 }),
      expect.any(Array),
    );
  });

  it('pins the request to the book when no destination is set at all, since its library is the only place known', async () => {
    const { service, repo } = makeService({
      repo: { findBookPlacement: vi.fn().mockResolvedValue(folderBook), findBookMediaKinds: vi.fn().mockResolvedValue(new Set(['ebook'])) },
    });

    await service.submit({ ...dto, mediaKind: 'audiobook', targetBookId: 42, fromBookPage: true }, user({ isSuperuser: true }));

    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ targetBookId: 42, targetLibraryId: 3, targetFolderId: 4 }), expect.any(Array));
  });

  it('lands the audiobook of an ebook in English (16) in the audiobook default (14), linked to the ebook, never in the ebook folder', async () => {
    const english = { ...folderBook, bookId: 2588, libraryId: 16, libraryFolderId: 18, folderPath: '/books/ebooks/English/Books/Harpman' };
    const { service, repo } = makeService({
      repo: { findBookPlacement: vi.fn().mockResolvedValue(english), findBookMediaKinds: vi.fn().mockResolvedValue(new Set(['ebook'])) },
      automationSettings: { resolveDestinationFor: vi.fn().mockResolvedValue({ libraryId: 14, folderId: 16 }) },
    });

    await service.submit({ ...dto, mediaKind: 'audiobook', targetBookId: 2588, fromBookPage: true }, user({ isSuperuser: true }));

    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({ targetBookId: null, sourceBookId: 2588, targetLibraryId: 14, targetFolderId: 16 }),
      expect.any(Array),
    );
  });

  it('lands in the library the request names, linked to the book, when that is not the book library', async () => {
    const { service, repo } = makeService({
      repo: { findBookPlacement: vi.fn().mockResolvedValue(folderBook), findBookMediaKinds: vi.fn().mockResolvedValue(new Set(['ebook'])) },
    });

    await service.submit({ ...dto, mediaKind: 'audiobook', targetBookId: 42, fromBookPage: true, targetLibraryId: 8 }, user({ isSuperuser: true }));

    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({ targetBookId: null, sourceBookId: 42, targetLibraryId: 8 }),
      expect.any(Array),
    );
  });

  it('never joins a book in a download folder: it lands in the default, linked to it, or asks where when there is none', async () => {
    const downloaded = { ...folderBook, libraryId: 17, downloadFolder: true };
    const withDefault = makeService({
      repo: { findBookPlacement: vi.fn().mockResolvedValue(downloaded), findBookMediaKinds: vi.fn().mockResolvedValue(new Set(['ebook'])) },
      automationSettings: { resolveDestinationFor: vi.fn().mockResolvedValue({ libraryId: 14, folderId: 16 }) },
    });
    await withDefault.service.submit({ ...dto, mediaKind: 'audiobook', targetBookId: 42, fromBookPage: true }, user({ isSuperuser: true }));
    expect(withDefault.repo.create).toHaveBeenCalledWith(
      expect.objectContaining({ targetBookId: null, sourceBookId: 42, targetLibraryId: 14 }),
      expect.any(Array),
    );

    const nowhere = makeService({
      repo: { findBookPlacement: vi.fn().mockResolvedValue(downloaded), findBookMediaKinds: vi.fn().mockResolvedValue(new Set(['ebook'])) },
    });
    await expect(
      nowhere.service.submit({ ...dto, mediaKind: 'audiobook', targetBookId: 42, fromBookPage: true }, user({ isSuperuser: true })),
    ).rejects.toMatchObject({ response: expect.objectContaining({ errorCode: 'SUBMIT_DESTINATION_REQUIRED' }) });
    expect(nowhere.repo.create).not.toHaveBeenCalled();
  });

  it('links a book a search aimed the request at but that it does not join, so the missing format is never an orphan', async () => {
    const english = { ...folderBook, bookId: 2588, libraryId: 16 };
    const { service, repo, dedupe } = makeService({
      repo: { findBookPlacement: vi.fn().mockResolvedValue(english), findBookMediaKinds: vi.fn().mockResolvedValue(new Set(['ebook'])) },
      automationSettings: { resolveDestinationFor: vi.fn().mockResolvedValue({ libraryId: 14, folderId: 16 }) },
    });

    await service.submit({ ...dto, mediaKind: 'audiobook', targetBookId: 2588 }, user({ isSuperuser: true }));

    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({ targetBookId: null, sourceBookId: 2588, targetLibraryId: 14 }),
      expect.any(Array),
    );
    expect(dedupe.findOwnedBookFor).toHaveBeenCalledWith(expect.anything(), expect.anything(), []);
  });

  it('files into a loose-file library the ordinary way, since a single file cannot hold a second format', async () => {
    const { service, repo } = makeService({
      repo: {
        findBookPlacement: vi.fn().mockResolvedValue({ ...folderBook, organizationMode: 'book_per_file' }),
        findBookMediaKinds: vi.fn().mockResolvedValue(new Set(['ebook'])),
      },
    });

    await service.submit({ ...dto, mediaKind: 'audiobook', targetBookId: 42, fromBookPage: true, targetLibraryId: 8 }, user({ isSuperuser: true }));

    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ targetBookId: null, targetLibraryId: 8 }), expect.any(Array));
  });

  it("files the ordinary way when the book's library keeps that format out, so the files are not refused on arrival", async () => {
    const { service, repo, automationSettings } = makeService({
      repo: { findBookPlacement: vi.fn().mockResolvedValue(audioOnlyBook), findBookMediaKinds: vi.fn().mockResolvedValue(new Set(['audiobook'])) },
      automationSettings: { resolveDestinationFor: vi.fn().mockResolvedValue({ libraryId: 7, folderId: 21 }) },
    });

    await service.submit({ ...dto, mediaKind: 'ebook', targetBookId: 42, fromBookPage: true }, user({ isSuperuser: true }));

    expect(automationSettings.resolveDestinationFor).toHaveBeenCalledWith('ebook');
    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({ targetBookId: null, sourceBookId: 42, targetLibraryId: 7, targetFolderId: 21 }),
      expect.any(Array),
    );
  });

  it("still pins the request when the book's library lets in a format of that medium", async () => {
    const { service, repo } = makeService({
      repo: {
        findBookPlacement: vi.fn().mockResolvedValue({ ...folderBook, allowedFormats: ['m4b', 'epub'] }),
        findBookMediaKinds: vi.fn().mockResolvedValue(new Set(['audiobook'])),
      },
    });

    await service.submit({ ...dto, mediaKind: 'ebook', targetBookId: 42, fromBookPage: true }, user({ isSuperuser: true }));

    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ targetBookId: 42, targetLibraryId: 3, targetFolderId: 4 }), expect.any(Array));
  });

  it('refuses a book in a library the requester cannot reach as if it did not exist', async () => {
    const { service, repo } = makeService({
      repo: { findBookPlacement: vi.fn().mockResolvedValue({ ...folderBook, libraryId: 99 }), findBookMediaKinds: vi.fn() },
    });

    await expect(service.submit({ ...dto, mediaKind: 'audiobook', targetBookId: 42, fromBookPage: true }, user())).rejects.toMatchObject({
      response: expect.objectContaining({ errorCode: 'SUBMIT_TARGET_BOOK_NOT_FOUND' }),
    });
    expect(repo.findBookMediaKinds).not.toHaveBeenCalled();
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('refuses a format the book already has', async () => {
    const { service, repo } = makeService({
      repo: { findBookPlacement: vi.fn().mockResolvedValue(folderBook), findBookMediaKinds: vi.fn().mockResolvedValue(new Set(['ebook'])) },
    });

    await expect(service.submit({ ...dto, targetBookId: 42, fromBookPage: true }, user({ isSuperuser: true }))).rejects.toMatchObject({
      response: expect.objectContaining({ errorCode: 'SUBMIT_TARGET_BOOK_HAS_MEDIUM', errorMeta: { mediaKind: 'ebook' } }),
    });
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('points a request it joins at the book, when that request lands in the same library', async () => {
    const existing = row({ id: 7, userId: 1, mediaKind: 'audiobook', targetLibraryId: 3 });
    const { service, repo } = makeService({
      dedupe: { findActiveRequestFor: vi.fn().mockResolvedValue(existing) },
      repo: {
        findBookPlacement: vi.fn().mockResolvedValue(folderBook),
        findBookMediaKinds: vi.fn().mockResolvedValue(new Set(['ebook'])),
        setTargetBookIfUnset: vi.fn().mockResolvedValue(true),
        findById: vi.fn().mockResolvedValue(joined({ id: 7, userId: 1, mediaKind: 'audiobook' })),
      },
    });

    const result = await service.submit({ ...dto, mediaKind: 'audiobook', targetBookId: 42, fromBookPage: true }, user({ isSuperuser: true }));

    expect(result.subscribed).toBe(true);
    expect(repo.setTargetBookIfUnset).toHaveBeenCalledWith(7, 42);
    expect(repo.setSourceBookIfUnset).toHaveBeenCalledWith(7, 42);
  });

  it("leaves a request it joins unpinned when the book's library keeps that format out", async () => {
    const existing = row({ id: 7, userId: 1, mediaKind: 'ebook', targetLibraryId: 3 });
    const { service, repo } = makeService({
      dedupe: { findActiveRequestFor: vi.fn().mockResolvedValue(existing) },
      repo: {
        findBookPlacement: vi.fn().mockResolvedValue(audioOnlyBook),
        findBookMediaKinds: vi.fn().mockResolvedValue(new Set(['audiobook'])),
        setTargetBookIfUnset: vi.fn().mockResolvedValue(true),
        findById: vi.fn().mockResolvedValue(joined({ id: 7, userId: 1, mediaKind: 'ebook' })),
      },
    });

    const result = await service.submit({ ...dto, mediaKind: 'ebook', targetBookId: 42, fromBookPage: true }, user({ isSuperuser: true }));

    expect(result.subscribed).toBe(true);
    expect(repo.setTargetBookIfUnset).not.toHaveBeenCalled();
    expect(repo.setSourceBookIfUnset).toHaveBeenCalledWith(7, 42);
  });

  it('keeps no source for a book it was only told to land beside, such as the copy the server matched for the other format', async () => {
    const { service, repo, dedupe } = makeService({
      repo: { findBookPlacement: vi.fn().mockResolvedValue(folderBook), findBookMediaKinds: vi.fn().mockResolvedValue(new Set(['ebook'])) },
    });

    await service.submit({ ...dto, mediaKind: 'audiobook', targetBookId: 42 }, user({ isSuperuser: true }));

    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ targetBookId: 42, sourceBookId: null }), expect.any(Array));
    expect(dedupe.findOwnedBookFor).toHaveBeenCalledWith(expect.anything(), expect.anything(), []);
  });

  it("names no source on somebody else's request it joins, while still pointing it at the book", async () => {
    const existing = row({ id: 7, userId: 2, mediaKind: 'audiobook', targetLibraryId: 3 });
    const { service, repo } = makeService({
      dedupe: { findActiveRequestFor: vi.fn().mockResolvedValue(existing) },
      repo: {
        findBookPlacement: vi.fn().mockResolvedValue(folderBook),
        findBookMediaKinds: vi.fn().mockResolvedValue(new Set(['ebook'])),
        setTargetBookIfUnset: vi.fn().mockResolvedValue(true),
        findById: vi.fn().mockResolvedValue(joined({ id: 7, userId: 2, mediaKind: 'audiobook' })),
      },
    });

    await service.submit({ ...dto, mediaKind: 'audiobook', targetBookId: 42, fromBookPage: true }, user({ isSuperuser: true }));

    expect(repo.setTargetBookIfUnset).toHaveBeenCalledWith(7, 42);
    expect(repo.setSourceBookIfUnset).not.toHaveBeenCalled();
  });
});

describe('BookRequestService grouped lists', () => {
  it("attaches each pair's folded-away half to the half that leads it, read in one batch", async () => {
    const lead = { ...joined({ id: 10, mediaKind: 'ebook', companionRequestId: 11 }), visibleCompanionId: 11 };
    const single = { ...joined({ id: 12 }), visibleCompanionId: null };
    const { service, repo } = makeService({
      repo: {
        findAll: vi.fn().mockResolvedValue({ items: [lead, single], total: 2 }),
        findByIds: vi.fn().mockResolvedValue([joined({ id: 11, mediaKind: 'audiobook', companionRequestId: 10 })]),
      },
    });

    const page = await service.listMine({ groupPairs: true }, user());

    expect(repo.findAll).toHaveBeenCalledWith(expect.objectContaining({ groupPairs: true }));
    expect(repo.findByIds).toHaveBeenCalledTimes(1);
    expect(repo.findByIds).toHaveBeenCalledWith([11]);
    expect(page.items[0]!.companion?.id).toBe(11);
    expect(page.items[1]!.companion).toBeNull();
  });

  it('leaves the shape alone for a caller that did not ask to group', async () => {
    const { service, repo } = makeService({
      repo: { findAll: vi.fn().mockResolvedValue({ items: [{ ...joined({ id: 10 }), visibleCompanionId: null }], total: 1 }), findByIds: vi.fn() },
    });

    const page = await service.listMine({}, user());

    expect(repo.findByIds).not.toHaveBeenCalled();
    expect(page.items[0]).not.toHaveProperty('companion');
  });
});

describe('BookRequestService.markFulfilled for one half of a pair', () => {
  it('hands the book on to the companion so the other half lands beside it', async () => {
    const { service, companions } = makeService({ companions: { handOn: vi.fn().mockResolvedValue(false) } });

    await service.markFulfilled(10, { matchedBookId: 42 }, moderator());

    expect(companions.handOn).toHaveBeenCalledWith(expect.objectContaining({ id: 10 }), 42);
  });
});

describe('BookRequestService list views', () => {
  const approver = () => user({ permissions: [Permission.BookRequestAccess, Permission.ManageBookRequests] });

  it('leaves the list exactly as it was when no view is asked for', async () => {
    const { service, repo } = makeService();

    await service.listMine({}, user());
    await service.listMine({ includeDismissed: true }, user());

    expect(repo.findAll).toHaveBeenNthCalledWith(1, expect.objectContaining({ userId: 1, excludeDismissedFor: 1 }));
    expect(repo.findAll).toHaveBeenNthCalledWith(2, expect.objectContaining({ excludeDismissedFor: undefined }));
    for (const [options] of repo.findAll.mock.calls) {
      expect(options).not.toHaveProperty('statuses');
      expect(options).not.toHaveProperty('onlyDismissedFor');
    }
  });

  it("narrows to the view's statuses without the caller's hidden rows, whatever includeDismissed says", async () => {
    const { service, repo } = makeService();

    await service.listAll({ view: 'closed', includeDismissed: true, q: 'dune', status: 'rejected' }, approver());

    expect(repo.findAll).toHaveBeenCalledWith(
      expect.objectContaining({ statuses: ['rejected', 'cancelled'], status: 'rejected', search: 'dune', excludeDismissedFor: 1 }),
    );
  });

  it('keeps only the hidden rows for the hidden view', async () => {
    const { service, repo } = makeService();

    await service.listMine({ view: 'hidden' }, user());

    const [options] = repo.findAll.mock.calls[0] as [Record<string, unknown>];
    expect(options).toMatchObject({ userId: 1, onlyDismissedFor: 1 });
    expect(options.excludeDismissedFor).toBeUndefined();
    expect(options).not.toHaveProperty('statuses');
  });
});

describe('BookRequestService view counts', () => {
  const approver = () => user({ permissions: [Permission.BookRequestAccess, Permission.ManageBookRequests] });

  /** A row stamped while automatic grabbing was off keeps its stamp, so the banner needs the setting as it is now. */
  it('reports whether automatic grabbing is on now next to the rows waiting for a pick', async () => {
    const get = vi.fn().mockResolvedValue({ autoGrabEnabled: false });
    const { service } = makeService({ repo: { countRows: vi.fn().mockResolvedValue(2) }, automationSettings: { get } });

    await expect(service.getAllViewCounts({}, approver())).resolves.toMatchObject({ awaitingManualPick: 2, autoGrabEnabled: false });
    get.mockResolvedValue({ autoGrabEnabled: true });
    await expect(service.getAllViewCounts({}, approver())).resolves.toMatchObject({ awaitingManualPick: 2, autoGrabEnabled: true });
  });

  /** Every figure goes through the list's own where clause, one count per view, all at once. */
  it('counts every view under the same filters, with hidden rows only in the hidden view', async () => {
    const countRows = vi.fn((options: Record<string, unknown>) => {
      if (options.failureCode === 'AUTOMATION_DISABLED') return Promise.resolve(1);
      if (options.onlyDismissedFor !== undefined) return Promise.resolve(4);
      const statuses = options.statuses as string[] | undefined;
      return Promise.resolve(statuses ? statuses.length : 20);
    });
    const { service } = makeService({ repo: { countRows } });

    const counts = await service.getMineViewCounts({ q: 'dune', mediaKind: 'ebook', view: 'closed', includeDismissed: true }, user());

    expect(counts).toEqual({
      active: 20,
      needs_action: 4,
      in_progress: 4,
      finished: 1,
      closed: 2,
      hidden: 4,
      awaitingManualPick: 1,
      autoGrabEnabled: true,
    });
    expect(countRows).toHaveBeenCalledTimes(7);
    for (const [options] of countRows.mock.calls) {
      expect(options).toMatchObject({ userId: 1, search: 'dune', mediaKind: 'ebook' });
      if (options.onlyDismissedFor === undefined) expect(options.excludeDismissedFor).toBe(1);
    }
    expect(countRows).toHaveBeenCalledWith(
      expect.objectContaining({ statuses: ['approved'], failureCode: 'AUTOMATION_DISABLED', excludeDismissedFor: 1 }),
    );
  });

  it('counts the approver queue without scoping it to the caller', async () => {
    const countRows = vi.fn().mockResolvedValue(0);
    const { service } = makeService({ repo: { countRows } });

    await service.getAllViewCounts({ requesterUserId: 42 }, approver());

    for (const [options] of countRows.mock.calls) {
      expect(options).toMatchObject({ requesterUserId: 42 });
      expect(options).not.toHaveProperty('userId');
    }
  });

  it('refuses the approver counts to somebody who cannot moderate', async () => {
    const countRows = vi.fn();
    const { service } = makeService({ repo: { countRows } });

    await expect(service.getAllViewCounts({}, user())).rejects.toThrow(ForbiddenException);
    expect(countRows).not.toHaveBeenCalled();
  });
});

describe('BookRequestService selection', () => {
  const approver = () => user({ permissions: [Permission.BookRequestAccess, Permission.ManageBookRequests] });

  function selected(overrides: Record<string, unknown> = {}) {
    return {
      id: 10,
      title: 'Dune',
      mediaKind: 'ebook',
      status: 'pending',
      userId: 1,
      fulfillerUserId: null,
      dismissed: false,
      subscribed: false,
      ...overrides,
    };
  }

  it('reports both halves of a pair under the row that leads it, in list order', async () => {
    const findSelection = vi.fn().mockResolvedValue({
      rows: [
        { lead: selected({ id: 10 }), companion: selected({ id: 11, mediaKind: 'audiobook', status: 'rejected' }) },
        { lead: selected({ id: 12, title: 'Emma', userId: 5, subscribed: true, dismissed: true }), companion: null },
      ],
      totalRows: 2,
    });
    const { service } = makeService({ repo: { findSelection } });

    const selection = await service.selectMine({ view: 'needs_action', q: 'a', sortBy: 'title', sortDir: 'asc', page: 3, limit: 5 }, user());

    expect(findSelection).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 1,
        statuses: ['pending', 'approved', 'needs_review', 'failed'],
        search: 'a',
        sortBy: 'title',
        sortDir: 'asc',
      }),
      1,
      BOOK_REQUEST_SELECT_ALL_LIMIT,
    );
    expect(selection.items.map((item) => [item.id, item.rowId])).toEqual([
      [10, 10],
      [11, 10],
      [12, 12],
    ]);
    expect(selection.items[2]).toMatchObject({ title: 'Emma', userId: 5, subscribed: true, dismissed: true });
    expect(selection).toMatchObject({ totalRows: 2, truncated: false });
  });

  /** A requester can sit in their own request's subscribers, and that is not following it. */
  it('never reports the caller as following their own request', async () => {
    const findSelection = vi.fn().mockResolvedValue({ rows: [{ lead: selected({ userId: 1, subscribed: true }), companion: null }], totalRows: 1 });
    const { service } = makeService({ repo: { findSelection } });

    const selection = await service.selectMine({}, user());

    expect(selection.items[0]!.subscribed).toBe(false);
  });

  it('says when more rows matched than a selection may hold', async () => {
    const findSelection = vi.fn().mockResolvedValue({ rows: [], totalRows: BOOK_REQUEST_SELECT_ALL_LIMIT + 1 });
    const { service } = makeService({ repo: { findSelection } });

    await expect(service.selectAll({}, approver())).resolves.toMatchObject({ truncated: true, totalRows: BOOK_REQUEST_SELECT_ALL_LIMIT + 1 });
  });

  it('refuses the approver selection to somebody who cannot moderate', async () => {
    const findSelection = vi.fn();
    const { service } = makeService({ repo: { findSelection } });

    await expect(service.selectAll({}, user())).rejects.toThrow(ForbiddenException);
    expect(findSelection).not.toHaveBeenCalled();
  });
});

/** The latest attempt of a request, as `findLatestForRequests` hands it back. */
function latestDownload(requestId: number, adapterType: string | null, clientKey: string | null = 'abc') {
  return { download: { id: requestId * 10, requestId, clientKey }, downloadClientAdapterType: adapterType };
}

describe('BookRequestService.cancelMany', () => {
  it('cancels every id and reports each one as updated, with no removed list', async () => {
    const { service, repo } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'pending' })) } });

    const result = await service.cancelMany({ ids: [10, 11, 10] }, user());

    expect(result.updated).toHaveLength(2);
    expect(result.failed).toEqual([]);
    expect(result).not.toHaveProperty('removed');
    expect(repo.updateIf).toHaveBeenCalledTimes(2);
  });

  it('names the rows it could not cancel instead of failing the whole batch', async () => {
    const { service } = makeService({
      repo: {
        findById: vi
          .fn()
          .mockImplementation((id: number) =>
            Promise.resolve(id === 11 ? joined({ id: 11, status: 'available', title: 'Watchers' }) : joined({ id, status: 'pending' })),
          ),
      },
    });

    const result = await service.cancelMany({ ids: [10, 11] }, user());

    expect(result.updated.map((item) => item.id)).toEqual([10]);
    expect(result.failed).toEqual([
      {
        id: 11,
        title: 'Watchers',
        reason: 'A request that is available can no longer be cancelled',
        errorCode: 'BOOK_REQUEST_NOT_CANCELLABLE',
        errorMeta: { status: 'available' },
      },
    ]);
  });

  /** The same files a single cancel from the page would take, read for the whole batch at once. */
  it('deletes files only where the latest attempt sits with a client that always deletes them', async () => {
    const findLatestForRequests = vi.fn().mockResolvedValue(
      new Map([
        [10, latestDownload(10, 'torbox')],
        [11, latestDownload(11, 'qbittorrent')],
        [12, latestDownload(12, 'torbox', null)],
      ]),
    );
    const { service, removal } = makeService({
      repo: { findById: vi.fn().mockImplementation((id: number) => Promise.resolve(joined({ id, status: 'downloading' }))) },
      downloads: { findLatestForRequests },
    });

    await service.cancelMany({ ids: [10, 11, 12, 13] }, user());

    // One read for the whole batch; the later ones are each cancelled row being mapped back.
    expect(findLatestForRequests).toHaveBeenNthCalledWith(1, [10, 11, 12, 13]);
    expect(removal.removeLatestForRequest.mock.calls.map(([id, deleteFiles]) => [id, deleteFiles])).toEqual([
      [10, true],
      [11, false],
      [12, false],
      [13, false],
    ]);
  });
});

describe('BookRequestService.restoreMany', () => {
  it('restores every visible id and names the ones the caller cannot see', async () => {
    const { service, repo } = makeService({
      repo: {
        findById: vi.fn().mockImplementation((id: number) => Promise.resolve(joined({ id, userId: id === 11 ? 9 : 1, status: 'cancelled' }))),
      },
    });

    const result = await service.restoreMany({ ids: [10, 11] }, user());

    expect(result.updated.map((item) => item.id)).toEqual([10]);
    expect(result.failed.map((failure) => failure.id)).toEqual([11]);
    expect(result).not.toHaveProperty('removed');
    expect(repo.restore).toHaveBeenCalledExactlyOnceWith(10, 1);
  });
});

describe('BookRequestService.leaveMany', () => {
  it('reports every request left as removed and none as updated, refusing the caller their own', async () => {
    const removeSubscriber = vi.fn().mockResolvedValue(true);
    const { service } = makeService({
      repo: {
        findById: vi.fn().mockImplementation((id: number) => Promise.resolve(joined({ id, userId: id === 12 ? 1 : 9 }))),
        isSubscriber: vi.fn().mockResolvedValue(true),
        removeSubscriber,
      },
    });

    const result = await service.leaveMany({ ids: [10, 11, 12] }, user());

    expect(result.updated).toEqual([]);
    expect(result.removed).toEqual([10, 11]);
    expect(result.failed.map((failure) => [failure.id, failure.reason])).toEqual([
      [12, 'This is your own request, so cancel or hide it rather than leaving it'],
    ]);
    expect(removeSubscriber).toHaveBeenCalledTimes(2);
  });

  it('still reports an empty removed list when nothing could be left', async () => {
    const { service } = makeService({ repo: { findById: vi.fn().mockResolvedValue(undefined) } });

    const result = await service.leaveMany({ ids: [10] }, user());

    expect(result).toMatchObject({ updated: [], removed: [] });
    expect(result.failed.map((failure) => failure.id)).toEqual([10]);
  });
});

describe('BookRequestService.removeMany', () => {
  const approver = () => user({ id: 2, permissions: [Permission.BookRequestAccess, Permission.ManageBookRequests] });

  it('deletes the settled rows, reports them as removed, and names the ones still being worked on', async () => {
    const { service, repo } = makeService({
      repo: {
        findById: vi
          .fn()
          .mockImplementation((id: number) =>
            Promise.resolve(id === 11 ? joined({ id: 11, status: 'downloading', title: 'Whistler' }) : joined({ id, status: 'available' })),
          ),
      },
    });

    const result = await service.removeMany({ ids: [10, 11, 12] }, approver());

    expect(result.updated).toEqual([]);
    expect(result.removed).toEqual([10, 12]);
    expect(result.failed.map((failure) => [failure.id, failure.title])).toEqual([[11, 'Whistler']]);
    expect(repo.remove).toHaveBeenCalledTimes(2);
  });

  it('applies the same file rule as a single delete from the page', async () => {
    const findLatestForRequests = vi.fn().mockResolvedValue(new Map([[10, latestDownload(10, 'torbox')]]));
    const { service, removal } = makeService({
      repo: { findById: vi.fn().mockImplementation((id: number) => Promise.resolve(joined({ id, status: 'available' }))) },
      downloads: { findLatestForRequests },
    });

    await service.removeMany({ ids: [10, 11] }, approver());

    expect(removal.removeLatestForRequest.mock.calls.map(([id, deleteFiles]) => [id, deleteFiles])).toEqual([
      [10, true],
      [11, false],
    ]);
  });

  it('refuses every row to somebody who cannot moderate', async () => {
    const { service, repo } = makeService({ repo: { findById: vi.fn().mockResolvedValue(joined({ status: 'available' })) } });

    const result = await service.removeMany({ ids: [10] }, user());

    expect(result.removed).toEqual([]);
    expect(result.failed.map((failure) => failure.reason)).toEqual(['You cannot delete book requests']);
    expect(repo.remove).not.toHaveBeenCalled();
  });
});

/**
 * The incident this check was widened for: ebook 2588 (English library 16) was on the shelf, yet an
 * ebook request made from audiobook record 6618 was accepted, because the check ran only for users
 * exempted from content filters and compared exact first authors. The real dedupe service and work
 * matcher run here; only the shelf is faked, answering the way the SQL does for the viewer.
 */
describe('BookRequestService.submit already-owned check', () => {
  const harpman: WorkBookRow = {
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
  const HIDDEN_TAG = 77;

  function withShelf(libraryIds: number[], books: WorkBookRow[] = [harpman], repo: Record<string, unknown> = {}) {
    const seen = (visibility: WorkVisibility) =>
      books.filter(
        (row) =>
          !(visibility && visibility.libraryIds !== null && !visibility.libraryIds.includes(row.libraryId)) &&
          !visibility?.contentFilters?.excludeTagIds.includes(HIDDEN_TAG),
      );
    const shelf = {
      findBooks: vi.fn((ids: number[], visibility: WorkVisibility) => Promise.resolve(seen(visibility).filter((row) => ids.includes(row.bookId)))),
      findLinkMembers: vi.fn((groupIds: number[], visibility: WorkVisibility) =>
        Promise.resolve(seen(visibility).filter((row) => row.linkGroupId !== null && groupIds.includes(row.linkGroupId))),
      ),
      findCandidates: vi.fn((_probe: unknown, visibility: WorkVisibility) => Promise.resolve(seen(visibility))),
    };
    const requests = { findActiveByDedupeKeys: vi.fn().mockResolvedValue(new Map()), findSubscribedRequestIds: vi.fn().mockResolvedValue(new Set()) };
    const real = new BookRequestDedupeService(requests as never, new WorkMatchService(shelf as unknown as WorkMatchRepository));
    const findOwnedBookFor = vi.fn(real.findOwnedBookFor.bind(real));
    return {
      findOwnedBookFor,
      ...makeService({
        dedupe: { findOwnedBookFor, ownedHint: real.ownedHint.bind(real), findActiveRequestFor: real.findActiveRequestFor.bind(real) },
        libraryService: { findAccessibleLibraryIds: vi.fn().mockResolvedValue(libraryIds) },
        repo,
      }),
    };
  }

  const ebookRequest = {
    title: 'I Who Have Never Known Men',
    mediaKind: 'ebook' as const,
    authors: ['Jacqueline Harpman'],
    isbn13: '9781473570801',
    language: 'en',
    targetLibraryId: 16,
  };
  /** The Goodreads book page of the ebook on the shelf, an edition id. */
  const goodreadsEdition = { providerKey: 'goodreads', providerId: '43208413' };
  const noFilters = { includeTagIds: [], excludeTagIds: [], includeGenreIds: [], excludeGenreIds: [] };
  const settled = expect.objectContaining({ status: 'available', matchedBookId: 2588 });
  const opened = expect.objectContaining({ status: 'pending', matchedBookId: null });
  /** The 409 a copy that may be this work answers with, so nothing is created until the requester asks anyway. */
  const possiblyOwned = (errorMeta: Record<string, string | number>) => ({
    response: expect.objectContaining({ statusCode: 409, errorCode: 'SUBMIT_POSSIBLY_OWNED', errorMeta }),
  });

  it('settles the request on the ebook a user without the exemption can see, by edition id in the same language', async () => {
    const { service, repo } = withShelf([14, 16]);

    await service.submit({ ...ebookRequest, ...goodreadsEdition }, user({ contentFilters: noFilters }));

    expect(repo.create).toHaveBeenCalledWith(settled, expect.any(Array));
  });

  it('settles on a book in the medium asked for that shares the print ISBN Goodreads sends, beside the same title and author', async () => {
    const stamped: WorkBookRow = { ...harpman, bookId: 6618, libraryId: 14, providerIds: [], formats: ['m4b'] };
    const { service, repo } = withShelf([14, 16], [stamped]);

    await service.submit({ ...ebookRequest, mediaKind: 'audiobook', providerKey: 'goodreads', providerId: '1' }, user());

    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'available', matchedBookId: 6618 }), expect.any(Array));
  });

  it('settles on the same ISBN, title and author in the same medium when neither side states a language, once the source says which medium the ISBN names', async () => {
    const audiobook: WorkBookRow = { ...harpman, bookId: 6618, libraryId: 14, providerIds: [], formats: ['m4b'], language: 'eee' };
    const { service, repo } = withShelf([14, 16], [audiobook]);
    const libroFm = { ...ebookRequest, mediaKind: 'audiobook' as const, providerKey: 'librofm', providerId: '9781473570801', language: undefined };

    await service.submit(libroFm, user());
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'available', matchedBookId: 6618 }), expect.any(Array));

    const wrongIsbn = withShelf([14, 16], [{ ...audiobook, title: 'The Lost' }]);
    await expect(wrongIsbn.service.submit(libroFm, user())).rejects.toMatchObject(
      possiblyOwned({ mediaKind: 'audiobook', bookId: 6618, title: 'The Lost' }),
    );
    expect(wrongIsbn.repo.create).not.toHaveBeenCalled();
  });

  it('refuses beside a book of another title sharing the ISBN in the same medium when a side does not say its language, and creates it when asked anyway', async () => {
    const wrongIsbn: WorkBookRow = { ...harpman, title: 'The Lost', authors: ['Jacqueline Harpman'], language: 'eee' };
    const { service, repo } = withShelf([14, 16], [wrongIsbn]);

    await expect(service.submit({ ...ebookRequest, language: undefined }, user())).rejects.toMatchObject(
      possiblyOwned({ mediaKind: 'ebook', bookId: 2588, title: 'The Lost' }),
    );
    expect(repo.create).not.toHaveBeenCalled();

    await service.submit({ ...ebookRequest, language: undefined, requestAnyway: true }, user());
    expect(repo.create).toHaveBeenCalledWith(opened, expect.any(Array));
  });

  it('refuses a whole pair when one half may already be on the shelf, then settles neither half on a book of another title once that half is asked anyway', async () => {
    const wrongIsbn: WorkBookRow = { ...harpman, title: 'The Lost', language: 'eee' };
    const ebook = row({ id: 10, mediaKind: 'ebook', companionRequestId: 11 });
    const audiobook = row({ id: 11, mediaKind: 'audiobook', companionRequestId: 10 });
    const { service, repo } = withShelf([14, 16], [wrongIsbn], {
      createPair: vi.fn().mockResolvedValue([ebook, audiobook]),
      findById: vi.fn().mockImplementation((id: number) => Promise.resolve({ ...joined(), request: id === 10 ? ebook : audiobook })),
    });
    const pair = {
      title: 'I Who Have Never Known Men',
      authors: ['Jacqueline Harpman'],
      isbn13: '9781473570801',
      ebook: { targetLibraryId: 16 },
      audiobook: { targetLibraryId: 14 },
    };

    await expect(service.submitPair(pair, user())).rejects.toMatchObject(possiblyOwned({ mediaKind: 'ebook', bookId: 2588, title: 'The Lost' }));
    expect(repo.createPair).not.toHaveBeenCalled();

    await service.submitPair({ ...pair, ebook: { targetLibraryId: 16, requestAnyway: true } }, user());
    const [entries] = repo.createPair.mock.calls[0] as [Array<{ data: Record<string, unknown> }>];
    expect(entries.map((entry) => entry.data)).toEqual([
      expect.objectContaining({ mediaKind: 'ebook', status: 'pending', matchedBookId: null, targetBookId: null }),
      expect.objectContaining({ mediaKind: 'audiobook', status: 'pending', matchedBookId: null, targetBookId: null }),
    ]);
  });

  it('asks the one hinted half of a pair anyway without lifting the check on the half already owned', async () => {
    const lostAudio: WorkBookRow = { ...harpman, bookId: 6618, libraryId: 14, title: 'The Lost', providerIds: [], formats: ['m4b'] };
    const ebook = row({ id: 10, mediaKind: 'ebook', companionRequestId: 11 });
    const audiobook = row({ id: 11, mediaKind: 'audiobook', companionRequestId: 10 });
    const { service, repo } = withShelf([14, 16], [harpman, lostAudio], {
      createPair: vi.fn().mockResolvedValue([ebook, audiobook]),
      findById: vi.fn().mockImplementation((id: number) => Promise.resolve({ ...joined(), request: id === 10 ? ebook : audiobook })),
      findBookPlacement: vi.fn().mockResolvedValue(null),
    });
    const pair = {
      title: 'I Who Have Never Known Men',
      authors: ['Jacqueline Harpman'],
      isbn13: '9781473570801',
      language: 'en',
      ebook: { targetLibraryId: 16 },
      audiobook: { targetLibraryId: 14 },
    };

    await expect(service.submitPair(pair, user())).rejects.toMatchObject(possiblyOwned({ mediaKind: 'audiobook', bookId: 6618, title: 'The Lost' }));
    expect(repo.createPair).not.toHaveBeenCalled();

    await service.submitPair({ ...pair, audiobook: { targetLibraryId: 14, requestAnyway: true } }, user());
    const [entries] = repo.createPair.mock.calls[0] as [Array<{ data: Record<string, unknown> }>];
    expect(entries.map((entry) => entry.data)).toEqual([
      expect.objectContaining({ mediaKind: 'ebook', status: 'available', matchedBookId: 2588 }),
      expect.objectContaining({ mediaKind: 'audiobook', status: 'pending', matchedBookId: null }),
    ]);
  });

  it('settles on an audiobook of the same title and author that carries the ISBN of the ebook the request was made from', async () => {
    const stamped: WorkBookRow = { ...harpman, bookId: 6618, libraryId: 14, language: null, formats: ['m4b'] };
    const { service, repo } = withShelf([14, 16], [harpman, stamped], {
      findBookPlacement: vi
        .fn()
        .mockResolvedValue({ bookId: 2588, libraryId: 16, status: 'present', organizationMode: 'book_per_folder', allowedFormats: [] }),
      findBookMediaKinds: vi.fn().mockResolvedValue(new Set(['ebook'])),
    });

    await service.submit({ ...ebookRequest, mediaKind: 'audiobook', language: undefined, targetBookId: 2588, fromBookPage: true }, user());

    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'available', matchedBookId: 6618 }), expect.any(Array));
  });

  it('refuses beside the ebook found from the record with the wrong author and ISBN, by title and surname, naming it', async () => {
    const { service, repo } = withShelf([14, 16]);

    await expect(service.submit({ ...ebookRequest, authors: ['TRN Harpman'], isbn13: '9781945492624' }, user())).rejects.toMatchObject(
      possiblyOwned({ mediaKind: 'ebook', bookId: 2588, title: 'I Who Have Never Known Men' }),
    );
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('lets the check stop nothing when asked to request anyway, names the copy it was held against as the source, and logs who asked for what', async () => {
    const { service, repo } = withShelf([14, 16], [harpman], { create: vi.fn((data: Record<string, unknown>) => Promise.resolve(row(data))) });
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    await service.submit({ ...ebookRequest, requestAnyway: true }, user());

    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'pending', matchedBookId: null, sourceBookId: 2588 }),
      expect.any(Array),
    );
    expect(log).toHaveBeenCalledWith(
      expect.stringMatching(/^\[book_request\.request_anyway\] \[end\] requestId=\S+ userId=1 mediaKind=ebook sourceBookId=2588 title="/),
    );
    log.mockRestore();
  });

  it('settles on a hidden book for a requester exempted for what they request only when the match is certain', async () => {
    const exempt = { ...noFilters, excludeTagIds: [HIDDEN_TAG], exemptRequestsFromUserId: 1 };

    const sure = withShelf([14, 16]);
    await sure.service.submit({ ...ebookRequest, ...goodreadsEdition }, user({ contentFilters: exempt }));
    expect(sure.repo.create).toHaveBeenCalledWith(settled, expect.any(Array));

    const loose = withShelf([14, 16]);
    await expect(loose.service.submit({ ...ebookRequest, isbn13: '9781945492624' }, user({ contentFilters: exempt }))).rejects.toMatchObject(
      possiblyOwned({ mediaKind: 'ebook' }),
    );
    expect(loose.repo.create).not.toHaveBeenCalled();
  });

  it('refuses without naming a book the filters hide, even to a requester exempted for what they request', async () => {
    const { service, repo } = withShelf([14, 16]);
    const exempt = { ...noFilters, excludeTagIds: [HIDDEN_TAG], exemptRequestsFromUserId: 1 };

    await expect(
      service.submit({ ...ebookRequest, authors: ['TRN Harpman'], isbn13: '9781945492624' }, user({ contentFilters: exempt })),
    ).rejects.toMatchObject(possiblyOwned({ mediaKind: 'ebook' }));
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('never names a book the filters hide as the source of a copy asked for anyway beside it', async () => {
    const { service, repo } = withShelf([14, 16]);
    const exempt = { ...noFilters, excludeTagIds: [HIDDEN_TAG], exemptRequestsFromUserId: 1 };

    await service.submit(
      { ...ebookRequest, authors: ['TRN Harpman'], isbn13: '9781945492624', requestAnyway: true },
      user({ contentFilters: exempt }),
    );

    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending', sourceBookId: null }), expect.any(Array));
  });

  it.each<[string, Partial<WorkBookRow>, Record<string, unknown>]>([
    [
      'Dune: House Atreides by Brian Herbert, asked for Dune by Frank Herbert',
      { title: 'Dune: House Atreides', authors: ['Brian Herbert', 'Kevin J. Anderson'] },
      { title: 'Dune', authors: ['Frank Herbert'] },
    ],
    [
      'Dune by Frank Herbert, asked for Dune with the subtitle House Atreides',
      { title: 'Dune', authors: ['Frank Herbert'] },
      { title: 'Dune', subtitle: 'House Atreides', authors: ['Brian Herbert'] },
    ],
    [
      'an abridged Dune, asked for the unabridged one',
      { title: 'Dune (Abridged)', authors: ['Frank Herbert'] },
      { title: 'Dune (Unabridged)', authors: ['Frank Herbert'] },
    ],
    [
      'Saga Volume 1, asked for Volume 2',
      { title: 'Saga (Volume 1)', authors: ['Brian K. Vaughan'] },
      { title: 'Saga (Volume 2)', authors: ['Brian K. Vaughan'] },
    ],
    [
      'the English EPUB, asked for the French one',
      { title: 'Dune', authors: ['Frank Herbert'] },
      { title: 'Dune', authors: ['Frank Herbert'], language: 'fr' },
    ],
    [
      'The Lord of the Rings, asked for The Fellowship of the Ring',
      { title: 'The Lord of the Rings', authors: ['J. R. R. Tolkien'] },
      { title: 'The Fellowship of the Ring', authors: ['J. R. R. Tolkien'] },
    ],
    [
      'Part One, asked for Part Two',
      { title: 'Words of Radiance (Part One)', authors: ['Brandon Sanderson'] },
      { title: 'Words of Radiance (Part Two)', authors: ['Brandon Sanderson'] },
    ],
  ])('neither settles nor hints when the shelf holds %s', async (_case, shelved, asked) => {
    const { service, repo } = withShelf([14, 16], [{ ...harpman, isbn13: null, providerIds: [], ...shelved }]);

    await service.submit({ ...ebookRequest, isbn13: undefined, ...asked }, user());

    expect(repo.create).toHaveBeenCalledWith(opened, expect.any(Array));
  });

  /**
   * Books from a copy of the live shelf, as the matcher read them when a request for each was made
   * anyway: typed, with its ISBN, and with its ISBN in English. Every one of them was only hinted at,
   * so the request was created, grabbed and filed as a second book.
   */
  describe('probes of books already on the live shelf', () => {
    const onShelf = (
      bookId: number,
      libraryId: number,
      title: string,
      author: string,
      isbn13: string | null,
      formats: string[],
      extra: Partial<WorkBookRow> = {},
    ) =>
      ({
        bookId,
        libraryId,
        title,
        subtitle: null,
        authors: [author],
        language: 'en',
        abridged: false,
        isbn10: null,
        isbn13,
        providerIds: [],
        formats,
        linkGroupId: null,
        ...extra,
      }) satisfies WorkBookRow;
    const ebooks: WorkBookRow[] = [
      onShelf(2566, 16, 'A Very Large Expanse of Sea', 'Tahereh Mafi', '9780062866585', ['epub'], { linkGroupId: 20 }),
      onShelf(2677, 16, 'Gallant', 'V. E. Schwab', '9780062835796', ['epub']),
      onShelf(6611, 16, 'Rock My Soul', 'bell hooks', '9780743457774', ['epub']),
      onShelf(2768, 17, '1776', 'David McCullough', '9780743226721', ['epub'], { language: null }),
      onShelf(3195, 17, 'Água Viva', 'Clarice Lispector', '9780811220729', ['epub'], { language: null }),
      onShelf(4428, 17, 'The Ones Who Got Away', 'Stephen Graham Jones', '9781504099462', ['epub'], { language: null }),
      onShelf(
        8,
        17,
        'Complex PTSD: From Surviving to Thriving: A Guide and Map for Recovering From Childhood Trauma',
        'Pete Walker',
        '9781492871842',
        ['epub'],
        {
          providerIds: [
            { provider: 'goodreads', id: '19513818' },
            { provider: 'google', id: '32AQnwEACAAJ' },
          ],
        },
      ),
      onShelf(
        152,
        2,
        'Anti-Inflammatory Drinks for Health: 100 Smoothies, Shots, Teas, Broths, and Seltzers to Help Prevent Disease, Lose Weight, Increase Energy, Look Radiant, Reduce Pain, and More!',
        'Maryea Flaherty',
        '9781507209592',
        ['epub'],
        {
          isbn10: '1507209584',
          providerIds: [
            { provider: 'goodreads', id: '40538848' },
            { provider: 'google', id: 'hpZ5DwAAQBAJ' },
          ],
        },
      ),
      onShelf(
        24,
        1,
        'The Complex PTSD Workbook: A Mind-Body Approach to Regaining Emotional Control and Becoming Whole',
        'Arielle Schwartz',
        '9781529312157',
        ['epub'],
      ),
    ];
    const bailey = onShelf(1841, 9, 'Because We Are Bad', 'Lily Bailey', '9780062696182', ['m4b'], {
      subtitle: 'OCD and a Girl Lost in Thought',
      language: null,
    });
    const mafiAudio = onShelf(2466, 14, 'A Very Large Expanse of Sea', 'Tahereh Mafi', null, ['m4a', 'm4b', 'mp3'], {
      language: 'English',
      linkGroupId: 20,
    });
    const shelf = () => withShelf([1, 2, 9, 14, 16, 17], [...ebooks, bailey, mafiAudio]);
    const asked = (book: WorkBookRow) => ({
      title: book.title!,
      authors: book.authors,
      mediaKind: 'ebook' as const,
      targetLibraryId: book.libraryId,
    });
    const probes = ebooks.map((book) => [book.bookId, book.title!, book] as const);

    it.each(probes)('refuses a typed request for owned book %i (%s), naming it, and creates it when asked anyway', async (bookId, title, book) => {
      const { service, repo } = shelf();

      await expect(service.submit(asked(book), user())).rejects.toMatchObject(possiblyOwned({ mediaKind: 'ebook', bookId, title }));
      expect(repo.create).not.toHaveBeenCalled();

      await service.submit({ ...asked(book), requestAnyway: true }, user());
      expect(repo.create).toHaveBeenCalledWith(opened, expect.any(Array));
    });

    it.each(probes)('settles a request with the ISBN of owned book %i (%s) on it', async (bookId, _title, book) => {
      const { service, repo } = shelf();

      await service.submit({ ...asked(book), isbn13: book.isbn13! }, user());

      expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'available', matchedBookId: bookId }), expect.any(Array));
    });

    it.each(probes)('settles a request in English with the ISBN of owned book %i (%s) on it', async (bookId, _title, book) => {
      const { service, repo } = shelf();

      await service.submit({ ...asked(book), isbn13: book.isbn13!, language: 'en' }, user());

      expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'available', matchedBookId: bookId }), expect.any(Array));
    });

    it.each(probes)('refuses a request typed with no author for owned book %i (%s), naming it', async (bookId, title, book) => {
      const { service, repo } = shelf();

      await expect(service.submit({ ...asked(book), authors: [] }, user())).rejects.toMatchObject(
        possiblyOwned({ mediaKind: 'ebook', bookId, title }),
      );
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('refuses an audiobook request typed with no author for Because We Are Bad beside owned book 1841, stored with its subtitle', async () => {
      const { service, repo } = shelf();

      await expect(service.submit({ title: 'Because We Are Bad', mediaKind: 'audiobook', targetLibraryId: 9 }, user())).rejects.toMatchObject(
        possiblyOwned({ mediaKind: 'audiobook', bookId: 1841, title: 'Because We Are Bad' }),
      );
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('refuses a typed audiobook request for Because We Are Bad beside owned book 1841, stored with its subtitle', async () => {
      const { service, repo } = shelf();

      await expect(
        service.submit({ title: 'Because We Are Bad', authors: ['Lily Bailey'], mediaKind: 'audiobook', targetLibraryId: 9 }, user()),
      ).rejects.toMatchObject(possiblyOwned({ mediaKind: 'audiobook', bookId: 1841, title: 'Because We Are Bad' }));
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('refuses an audiobook request for A Very Large Expanse of Sea with the ebook ISBN beside owned audiobook 2466, and settles on it in English', async () => {
      const request = { ...asked(mafiAudio), mediaKind: 'audiobook' as const, isbn13: '9780062866585' };

      const unstated = shelf();
      await expect(unstated.service.submit(request, user())).rejects.toMatchObject(
        possiblyOwned({ mediaKind: 'audiobook', bookId: 2466, title: 'A Very Large Expanse of Sea' }),
      );
      expect(unstated.repo.create).not.toHaveBeenCalled();

      const english = shelf();
      await english.service.submit({ ...request, language: 'en' }, user());
      expect(english.repo.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'available', matchedBookId: 2466 }), expect.any(Array));
    });
  });

  it('does not tell a user who cannot see the library', async () => {
    const { service, repo } = withShelf([14]);

    await service.submit({ ...ebookRequest, targetLibraryId: 14 }, user());

    expect(repo.create).toHaveBeenCalledWith(opened, expect.any(Array));
  });

  it('does not tell a user whose content filters hide the book', async () => {
    const { service, repo } = withShelf([14, 16]);

    await service.submit(ebookRequest, user({ contentFilters: { ...noFilters, excludeTagIds: [HIDDEN_TAG] } }));

    expect(repo.create).toHaveBeenCalledWith(opened, expect.any(Array));
  });

  it('does not count the ebook against an audiobook request', async () => {
    const { service, repo } = withShelf([14, 16]);

    await service.submit({ ...ebookRequest, mediaKind: 'audiobook', targetLibraryId: 14 }, user());

    expect(repo.create).toHaveBeenCalledWith(opened, expect.any(Array));
  });
});

/**
 * The whole chain behind "I cannot get the audiobook from the book page": an EPUB with no stated
 * language, in the Requests library, which takes ebooks only, so the audiobook becomes a book of its own.
 */
describe('an audiobook asked for from the page of an EPUB that states no language', () => {
  const ISBN_EPUB = '9781473570801';
  const ISBN_AUDIO = '9781945492624';
  const title = 'I Who Have Never Known Men';
  const authors = ['Jacqueline Harpman'];

  function chain() {
    const shelf: WorkBookRow[] = [
      {
        bookId: 501,
        libraryId: 19,
        title,
        authors,
        subtitle: null,
        language: 'eee',
        abridged: false,
        isbn10: null,
        isbn13: ISBN_EPUB,
        providerIds: [],
        formats: ['epub'],
        linkGroupId: null,
      },
    ];
    const visible = (visibility: WorkVisibility, row: WorkBookRow) =>
      visibility === null || visibility.libraryIds === null || visibility.libraryIds.includes(row.libraryId);
    const shelfRepo = {
      findBooks: vi.fn((ids: number[], visibility: WorkVisibility) =>
        Promise.resolve(shelf.filter((row) => ids.includes(row.bookId) && visible(visibility, row))),
      ),
      findCandidates: vi.fn((_probe: unknown, visibility: WorkVisibility) => Promise.resolve(shelf.filter((row) => visible(visibility, row)))),
      findLinkMembers: vi.fn((groupIds: number[], visibility: WorkVisibility) =>
        Promise.resolve(shelf.filter((row) => row.linkGroupId !== null && groupIds.includes(row.linkGroupId) && visible(visibility, row))),
      ),
    };
    const works = new WorkMatchService(shelfRepo as unknown as WorkMatchRepository);
    const dedupe = new BookRequestDedupeService(
      { findActiveByDedupeKeys: vi.fn().mockResolvedValue(new Map()), findSubscribedRequestIds: vi.fn().mockResolvedValue(new Set()) } as never,
      works,
    );

    // The link store is the shelf itself, so a link the pairing makes is what the matcher reads next.
    const linkRepo = {
      transaction: vi.fn(async (work: (tx: unknown) => Promise<unknown>) => work({})),
      findMemberships: vi.fn((ids: number[]) =>
        Promise.resolve(
          shelf
            .filter((row) => ids.includes(row.bookId) && row.linkGroupId !== null)
            .map((row) => ({ bookId: row.bookId, groupId: row.linkGroupId!, leadBookId: null })),
        ),
      ),
      findMemberIds: vi.fn((groupIds: number[]) =>
        Promise.resolve(shelf.filter((row) => row.linkGroupId !== null && groupIds.includes(row.linkGroupId)).map((row) => row.bookId)),
      ),
      findBookLibraries: vi.fn().mockResolvedValue([]),
      createGroup: vi.fn().mockResolvedValue(40),
      addMembers: vi.fn((_tx: unknown, groupId: number, bookIds: number[]) => {
        for (const row of shelf) if (bookIds.includes(row.bookId)) row.linkGroupId = groupId;
        return Promise.resolve();
      }),
    };
    const links = new BookLinkService(
      linkRepo as never,
      {} as never,
      { emitBookLinksChanged: vi.fn() } as never,
      { notifyChanged: vi.fn() } as never,
    );
    const readAlong = {
      update: vi.fn((apply: (store: ReturnType<typeof emptyReadAlongPairsStore>) => unknown) => Promise.resolve(apply(emptyReadAlongPairsStore()))),
    };
    const pairing = new RequestImportPairingService(
      { findActingUser: vi.fn().mockResolvedValue(user()) } as never,
      { findAccessibleLibraryIds: vi.fn().mockResolvedValue([14, 19]) } as never,
      works,
      links,
      readAlong as never,
      { updateIf: vi.fn().mockResolvedValue(undefined) } as never,
    );

    const fixture = makeService({
      dedupe: {
        findOwnedBookFor: dedupe.findOwnedBookFor.bind(dedupe),
        ownedHint: dedupe.ownedHint.bind(dedupe),
        findActiveRequestFor: dedupe.findActiveRequestFor.bind(dedupe),
      },
      repo: {
        findBookPlacement: vi.fn().mockResolvedValue({
          bookId: 501,
          libraryId: 19,
          libraryFolderId: 3,
          folderPath: '/requests/harpman',
          status: 'present',
          organizationMode: 'book_per_folder',
          allowedFormats: ['epub'],
        }),
        findBookMediaKinds: vi.fn().mockResolvedValue(new Set(['ebook'])),
      },
      automationSettings: { resolveDestinationFor: vi.fn().mockResolvedValue({ libraryId: 14, folderId: 21 }) },
      libraryService: { findAccessibleLibraryIds: vi.fn().mockResolvedValue([14, 19]) },
    });
    return { ...fixture, shelf, dedupe, pairing, linkRepo };
  }

  // What the book page sends: the EPUB's own title, authors and ISBN, and its (missing) language.
  const fromPage = { title, authors, isbn13: ISBN_EPUB, mediaKind: 'audiobook' as const, targetBookId: 501, fromBookPage: true };

  it('ends as one link group, owned on the EPUB page, and asking again downloads nothing', async () => {
    const { service, repo, shelf, dedupe, pairing } = chain();

    // 1. The request remembers the page's book although the files cannot join it.
    await service.submit(fromPage, user());
    const [insert] = repo.create.mock.calls[0] as [Record<string, unknown>];
    expect(insert).toMatchObject({ status: 'pending', targetBookId: null, sourceBookId: 501, targetLibraryId: 14 });
    const request = { ...insert, id: 300, companionRequestId: null } as unknown as BookRequestRow;

    // 2. The import: the m4b says nothing, the lookup found the audiobook edition with its own ISBN.
    const tags = { title: `${title} (Unabridged)`, authors } as BookDockMetadata;
    const lookup = { title, authors, isbn13: ISBN_AUDIO, language: 'en', coverUrl: 'https://covers.example/audio.jpg' } as BookDockMetadata;
    const identity = requestImportIdentity(request, tags, lookup, { isbn13: ISBN_EPUB, isbn10: null, authors });
    const filed = mergeBookDockMetadata(tags, mergeBookDockMetadata(lookup, identity, null), null);
    expect(filed).toMatchObject({ language: 'en', isbn13: ISBN_AUDIO, coverUrl: 'https://covers.example/audio.jpg' });
    shelf.push({
      bookId: 900,
      libraryId: 14,
      title: filed!.title ?? title,
      authors: filed!.authors ?? authors,
      subtitle: null,
      language: filed!.language ?? null,
      abridged: false,
      isbn10: null,
      isbn13: filed!.isbn13 ?? null,
      providerIds: [],
      formats: ['m4b'],
      linkGroupId: null,
    });

    // 3. Pairing links it to the EPUB she asked from.
    await expect(pairing.pairImported(request, 900)).resolves.toEqual({ kind: 'linked', bookId: 501 });
    expect(shelf.map((row) => row.linkGroupId)).toEqual([40, 40]);

    // 4. The EPUB page now says the audiobook is in the library.
    const [availability] = await dedupe.checkAvailability(
      [{ title, author: authors[0], isbn13: ISBN_EPUB, mediaKind: 'audiobook', bookId: 501 }],
      1,
      { libraryIds: [14, 19] },
    );
    expect(availability).toMatchObject({ ownedBookId: 900, possiblyOwnedBookId: null });

    // 5. Pressing the button anyway settles on the copy she has instead of downloading a second one.
    await service.submit(fromPage, user());
    expect(repo.create).toHaveBeenCalledTimes(2);
    expect(repo.create.mock.calls[1]![0]).toMatchObject({ status: 'available', matchedBookId: 900 });
  });

  it.each([
    ['states no language', 'eee', { ownedBookId: 900, possiblyOwnedBookId: null }, 'available'],
    ['is in another stated language', 'fr', { ownedBookId: null, possiblyOwnedBookId: 900 }, 'refused'],
  ])('weighs an audiobook she linked to the EPUB by hand that %s', async (_case, language, answer, status) => {
    const { service, repo, shelf, dedupe } = chain();
    shelf[0]!.language = 'en';
    shelf[0]!.linkGroupId = 40;
    shelf.push({ ...shelf[0]!, bookId: 900, libraryId: 14, language, isbn13: null, formats: ['m4b'] });

    const [availability] = await dedupe.checkAvailability(
      [{ title, author: authors[0], isbn13: ISBN_EPUB, mediaKind: 'audiobook', bookId: 501, language: 'en' }],
      1,
      { libraryIds: [14, 19] },
    );
    expect(availability).toMatchObject(answer);

    const submitted = service.submit({ ...fromPage, language: 'en' }, user());
    if (status === 'refused') {
      await expect(submitted).rejects.toMatchObject({
        response: expect.objectContaining({ errorCode: 'SUBMIT_POSSIBLY_OWNED', errorMeta: expect.objectContaining({ bookId: 900 }) }),
      });
      expect(repo.create).not.toHaveBeenCalled();
    } else {
      await submitted;
      expect(repo.create.mock.calls[0]![0]).toMatchObject({ status });
    }
    expect(shelf.map((row) => row.linkGroupId)).toEqual([40, 40]);
  });
});

/**
 * The Darkening and The Lightstruck, two books the live shelf files under one ISBN, both in English.
 * The Lightstruck EPUB is linked by hand to its audiobook.
 */
describe('a book whose ISBN the shelf also files under another title in the same language', () => {
  const ISBN = '9781529355529';
  const authors = ['Sunya Mara'];

  function onShelf(overrides: Partial<WorkBookRow> & { bookId: number }): WorkBookRow {
    return {
      libraryId: 16,
      title: null,
      subtitle: null,
      authors,
      language: 'en',
      abridged: false,
      isbn10: null,
      isbn13: ISBN,
      providerIds: [],
      formats: ['epub'],
      linkGroupId: null,
      ...overrides,
    };
  }

  function setup(shelf: WorkBookRow[], pageBookId: number | null = null) {
    const shelfRepo = {
      findBooks: vi.fn((ids: number[]) => Promise.resolve(shelf.filter((book) => ids.includes(book.bookId)))),
      findCandidates: vi.fn().mockResolvedValue(shelf),
      findLinkMembers: vi.fn((groupIds: number[]) =>
        Promise.resolve(shelf.filter((book) => book.linkGroupId !== null && groupIds.includes(book.linkGroupId))),
      ),
    };
    const dedupe = new BookRequestDedupeService(
      { findActiveByDedupeKeys: vi.fn().mockResolvedValue(new Map()), findSubscribedRequestIds: vi.fn().mockResolvedValue(new Set()) } as never,
      new WorkMatchService(shelfRepo as unknown as WorkMatchRepository),
    );
    const fixture = makeService({
      dedupe: {
        findOwnedBookFor: dedupe.findOwnedBookFor.bind(dedupe),
        ownedHint: dedupe.ownedHint.bind(dedupe),
        findActiveRequestFor: dedupe.findActiveRequestFor.bind(dedupe),
      },
      repo: {
        findBookPlacement: vi
          .fn()
          .mockResolvedValue({ bookId: pageBookId, libraryId: 16, status: 'present', organizationMode: 'book_per_folder', allowedFormats: [] }),
        findBookMediaKinds: vi.fn().mockResolvedValue(new Set(['ebook'])),
      },
      libraryService: { findAccessibleLibraryIds: vi.fn().mockResolvedValue([14, 16]) },
    });
    return { ...fixture, dedupe };
  }

  const darkening = onShelf({ bookId: 2606, title: 'The Darkening' });
  const lightstruck = onShelf({ bookId: 2607, title: 'The Lightstruck', linkGroupId: 99 });
  const lightstruckAudio = onShelf({
    bookId: 2499,
    libraryId: 14,
    title: 'The Lightstruck',
    language: 'English',
    isbn13: null,
    formats: ['mp3'],
    linkGroupId: 99,
  });
  const shelf = [darkening, lightstruck, lightstruckAudio];
  const fromPage = (book: WorkBookRow) => ({
    title: book.title!,
    authors,
    isbn13: ISBN,
    language: 'en',
    mediaKind: 'audiobook' as const,
    targetLibraryId: 16,
    targetBookId: book.bookId,
    fromBookPage: true,
  });
  const availabilityOf = (book: WorkBookRow) => ({
    title: book.title!,
    author: authors[0],
    isbn13: ISBN,
    mediaKind: 'audiobook' as const,
    bookId: book.bookId,
    language: 'en',
  });

  it('neither settles nor shows as owned the audiobook linked to The Lightstruck on the page of The Darkening, only refuses beside it', async () => {
    const { service, repo, dedupe } = setup(shelf, 2606);

    const [availability] = await dedupe.checkAvailability([availabilityOf(darkening)], 1, { libraryIds: [14, 16] });
    expect(availability).toMatchObject({ ownedBookId: null, possiblyOwnedBookId: 2499 });

    await expect(service.submit(fromPage(darkening), user())).rejects.toMatchObject({
      response: expect.objectContaining({
        errorCode: 'SUBMIT_POSSIBLY_OWNED',
        errorMeta: { mediaKind: 'audiobook', bookId: 2499, title: 'The Lightstruck' },
      }),
    });
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('still owns the audiobook from the page of The Lightstruck, which a person linked to it', async () => {
    const { service, repo, dedupe } = setup(shelf, 2607);

    const [availability] = await dedupe.checkAvailability([availabilityOf(lightstruck)], 1, { libraryIds: [14, 16] });
    expect(availability).toMatchObject({ ownedBookId: 2499, possiblyOwnedBookId: null });

    await service.submit(fromPage(lightstruck), user());
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'available', matchedBookId: 2499 }), expect.any(Array));
  });

  it('settles a Libro.fm audiobook request only on the audiobook of the same title that carries its ISBN, both in English', async () => {
    const libroFm = {
      title: 'The Lightstruck',
      authors,
      isbn13: ISBN,
      language: 'en',
      mediaKind: 'audiobook' as const,
      targetLibraryId: 14,
      providerKey: 'librofm',
      providerId: ISBN,
    };
    const darkeningAudio = onShelf({ bookId: 2498, libraryId: 14, title: 'The Darkening', formats: ['m4b'] });

    const wrong = setup([darkeningAudio]);
    await expect(wrong.service.submit(libroFm, user())).rejects.toMatchObject({
      response: expect.objectContaining({
        errorCode: 'SUBMIT_POSSIBLY_OWNED',
        errorMeta: { mediaKind: 'audiobook', bookId: 2498, title: 'The Darkening' },
      }),
    });
    expect(wrong.repo.create).not.toHaveBeenCalled();

    const right = setup([{ ...darkeningAudio, title: 'The Lightstruck' }]);
    await right.service.submit(libroFm, user());
    expect(right.repo.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'available', matchedBookId: 2498 }), expect.any(Array));
  });
});

/**
 * Live, 2026-12-10 20:05 to 20:06 UTC: user 1 asked for the audiobook of The Eleventh Metal from its
 * book page (request 151), then two more presses answered 409 within 20 seconds, between opening
 * the page of Mistborn: The Final Empire (book 4881) and the next one. An m4b of that book is on the
 * shelf in another library (book 2164). This replays both halves: the same person asking again for
 * a request they own is answered with that request, never a refusal, and the 409 is the
 * possibly-owned refusal on the other book, naming the copy.
 */
describe('BookRequestService.submit, a book page pressed again (request 151)', () => {
  const ebookPage = (bookId: number) => ({
    bookId,
    libraryId: 18,
    folderId: 4,
    status: 'present',
    organizationMode: 'book_per_folder',
    allowedFormats: [],
  });
  const eleventhMetal = {
    title: 'The Eleventh Metal',
    mediaKind: 'audiobook' as const,
    authors: ['Brandon Sanderson'],
    targetBookId: 4889,
    fromBookPage: true,
    language: 'en',
  };
  const owner = user({ id: 1, isSuperuser: true });

  it('answers the owner asking again for their approved request with that request, not a 409', async () => {
    const own = row({
      id: 151,
      userId: 1,
      mediaKind: 'audiobook',
      status: 'approved',
      title: 'The Eleventh Metal',
      authors: ['Brandon Sanderson'],
      sourceBookId: 4889,
    });
    const findActiveRequestFor = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValue(own);
    const { service, repo } = makeService({
      repo: {
        findBookPlacement: vi.fn().mockResolvedValue(ebookPage(4889)),
        findBookMediaKinds: vi.fn().mockResolvedValue(new Set(['ebook'])),
        create: vi.fn().mockResolvedValue(own),
        findById: vi.fn().mockResolvedValue(joined({ id: 151, userId: 1, mediaKind: 'audiobook', status: 'approved', title: 'The Eleventh Metal' })),
      },
      dedupe: { findActiveRequestFor },
    });

    await service.submit(eleventhMetal, owner);
    expect(repo.create).toHaveBeenCalledTimes(1);

    for (const press of [2, 3]) {
      const again = await service.submit(eleventhMetal, owner);
      expect(again, `press ${press}`).toMatchObject({ subscribed: true, request: { id: 151, status: 'approved' } });
    }
    expect(repo.create).toHaveBeenCalledTimes(1);
    expect(repo.addSubscriber).not.toHaveBeenCalled();
  });

  it('refuses the audiobook of Mistborn: The Final Empire with 409 SUBMIT_POSSIBLY_OWNED naming the m4b on the shelf, and no request id', async () => {
    const { service, repo } = makeService({
      repo: { findBookPlacement: vi.fn().mockResolvedValue(ebookPage(4881)), findBookMediaKinds: vi.fn().mockResolvedValue(new Set(['ebook'])) },
      dedupe: {
        findOwnedBookFor: vi
          .fn()
          .mockResolvedValue({ bookId: 2164, libraryId: 14, confidence: 'probable', matchedOn: 'title', viaBookId: null, media: ['audiobook'] }),
        ownedHint: vi.fn().mockResolvedValue({ bookId: 2164, title: 'Mistborn: The Final Empire' }),
      },
    });

    const finalEmpire = { ...eleventhMetal, title: 'Mistborn: The Final Empire', targetBookId: 4881 };
    await expect(service.submit(finalEmpire, owner)).rejects.toMatchObject({
      response: expect.objectContaining({
        statusCode: 409,
        errorCode: 'SUBMIT_POSSIBLY_OWNED',
        errorMeta: { mediaKind: 'audiobook', bookId: 2164, title: 'Mistborn: The Final Empire' },
      }),
    });
    expect(repo.create).not.toHaveBeenCalled();
  });
});
