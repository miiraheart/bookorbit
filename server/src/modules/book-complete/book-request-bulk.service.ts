import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { GET_COMPLETE_NEEDS_READ_ALONG_ERROR_CODE, MAX_BULK_REQUEST_ITEMS } from '@bookorbit/types';
import type {
  BulkRequestPreview,
  BookRequestMediaKind,
  BookRequestStatus,
  BulkRequestAction,
  BulkRequestBatch,
  BulkRequestHalfResult,
  BulkRequestItemPayload,
  CreateBulkRequestPayload,
} from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { AuthService } from '../auth/auth.service';
import { BookRequestService } from '../book-request/book-request.service';
import { JobChangesService } from '../jobs/job-changes.service';
import { canGenerateReadAlong } from '../read-aloud/read-aloud-presenter.service';
import { UserPreferencesService } from '../user-preferences/user-preferences.service';
import { BookCompletionService } from './book-completion.service';
import { BookRequestBulkRepository, type BulkBatchRow, type BulkItemRow } from './book-request-bulk.repository';
import {
  availabilityQuery,
  half,
  halfFromError,
  halfFromSubmit,
  keepEarlier,
  kindsFor,
  presentHalf,
  skipFromAvailability,
  stoppedHalves,
} from './bulk-plan';

/** At least this long between two books, so a batch never stacks searches on the trackers. */
export const BULK_MIN_GAP_MS = 15_000;
/** The longest one book's search may hold the queue before the next goes anyway. */
export const BULK_MAX_WAIT_MS = 180_000;
const BULK_POLL_MS = 3_000;
/** How long the queue rests after it stopped on an error (the database away, say) before it starts again by itself. */
export const BULK_RETRY_MS = 60_000;
/** How many times one book is tried after an unexpected failure before it is closed, so a bad book never holds the queue. */
export const BULK_ITEM_ATTEMPTS = 3;
/** What the batch owner reads for such a book: the error itself only goes to the log. */
export const BULK_ITEM_FAILED_MESSAGE = 'This book could not be asked for. Try again later.';

/** Following a "complete" failed after its requests went out: they are kept whatever happens next. */
class CompletionTrackingError extends Error {
  constructor(
    readonly halves: BulkRequestHalfResult[],
    readonly cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = cause instanceof Error ? cause.name : 'Error';
  }
}

function requestedIds(halves: BulkRequestHalfResult[]): number[] {
  return halves.filter((half) => half.outcome === 'requested' && half.requestId !== null).map((half) => half.requestId!);
}

interface ItemOutcome {
  halves: BulkRequestHalfResult[];
  completionId: number | null;
  stop: boolean;
}

/**
 * Bulk requests, one book at a time. Each book goes through the request service the way its own
 * button would send it; the next book waits until that one's search has finished (no two searches
 * from a batch overlap), with a floor and a ceiling on the wait. Items are stored, so a restart
 * resumes the batch, and an item caught mid-submit is sent again, which returns the request it
 * already made.
 */
@Injectable()
export class BookRequestBulkService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(BookRequestBulkService.name);
  private running: Promise<void> | null = null;
  /** Unexpected failures per bulk item in this run of the server. */
  private readonly attempts = new Map<number, number>();
  /** What a try of an item asked for, kept beside the row's own copy in case saving that copy failed. */
  private readonly made = new Map<number, BulkRequestHalfResult[]>();
  private stopped = false;
  /** Replaced in tests, so pacing runs on a fake clock. */
  sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref());
  now = () => Date.now();
  private currentBatchId: number | null = null;

  constructor(
    private readonly repository: BookRequestBulkRepository,
    private readonly requests: BookRequestService,
    private readonly auth: AuthService,
    private readonly completions: BookCompletionService,
    private readonly preferences: UserPreferencesService,
    private readonly jobChanges: JobChangesService,
  ) {}

  onApplicationBootstrap(): void {
    void this.settle()
      .catch((error: unknown) => this.warnSettle(null, error))
      .then(() => this.kick());
  }

  onModuleDestroy(): void {
    this.stopped = true;
  }

  async enqueue(payload: CreateBulkRequestPayload, user: RequestUser): Promise<BulkRequestBatch> {
    this.assertSendable(payload, user);
    const batchId = await this.repository.createBatch(user.id, payload.action, payload.items);
    this.logger.log(
      `[book_request.bulk] [start] batchId=${batchId} userId=${user.id} action=${payload.action} items=${payload.items.length} - bulk request queued`,
    );
    this.jobChanges.notify({ type: 'bulk-request', ownerId: user.id, state: true });
    void this.kick();
    return this.getBatch(batchId, user);
  }

  /**
   * Cancels a batch from the Jobs area: books not reached yet are closed as cancelled, the one being
   * asked for now finishes, and requests already made stay. Null when it had already ended or stopped.
   */
  async cancel(batchId: number, actor: RequestUser): Promise<BulkBatchRow | null> {
    const [batch] = await this.repository.findBatchesByIds([batchId]);
    if (!batch) return null;
    const stopped = await this.repository.stopBatch(batch.id, 'cancelled', () => stoppedHalves(batch.action, 'cancelled'));
    if (!stopped) return null;
    this.logger.log(
      `[book_request.bulk] [end] batchId=${batch.id} userId=${batch.userId} actorId=${actor.id} reason=cancelled - bulk request cancelled`,
    );
    // The cancel stands once stopped; a batch that cannot be ended now is ended by the queue, woken to retry it.
    await this.settle(batch.id).catch((error: unknown) => {
      this.warnSettle(batch.id, error);
      void this.kick();
    });
    this.jobChanges.notify({ type: 'bulk-request', ownerId: batch.userId, state: true });
    const [after] = await this.repository.findBatchesByIds([batch.id]);
    return after ?? null;
  }

  /** Ends the batches with nothing left to do, and says so on the Jobs page. */
  private async settle(batchId?: number): Promise<void> {
    const ended = await this.repository.settleBatches(batchId);
    for (const batch of ended) {
      this.logger.log(
        `[book_request.bulk] [end] batchId=${batch.id} userId=${batch.userId} action=${batch.action} durationMs=${this.now() - batch.createdAt.getTime()} reason=${batch.stoppedReason ?? 'done'} status=${batch.status} - bulk request finished`,
      );
      this.jobChanges.notify({ type: 'bulk-request', ownerId: batch.userId, state: true });
    }
  }

  private warnSettle(batchId: number | null, error: unknown): void {
    this.logger.warn(
      `[book_request.bulk_settle] [fail] batchId=${batchId ?? 'all'} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - bulk request states not settled`,
    );
  }

  /**
   * What sending these books would do, read with the same availability check the run makes and
   * nothing sent: the confirm dialog says how many formats are asked for, which are already on the
   * shelf (a "complete" links the book with that copy) and whether they skip approval.
   */
  async preview(payload: CreateBulkRequestPayload, user: RequestUser): Promise<BulkRequestPreview> {
    this.assertSendable(payload, user);
    const kinds = kindsFor(payload.action);
    const items = await Promise.all(payload.items.map((item) => this.withDefaultLanguage(item, user)));
    const availability = await this.requests.checkAvailability(
      items.flatMap((item) => kinds.map((kind) => availabilityQuery(item, kind))),
      user,
    );
    const preview: BulkRequestPreview = {
      books: items.length,
      formats: kinds,
      autoApproved: this.requests.canAutoApprove(user),
      toRequest: 0,
      alreadyAsked: 0,
      onShelf: [],
    };
    items.forEach((item, itemIndex) =>
      kinds.forEach((mediaKind, kindIndex) => {
        const skip = skipFromAvailability(mediaKind, availability[itemIndex * kinds.length + kindIndex]);
        if (!skip) preview.toRequest += 1;
        else if (skip.reason === 'requested') preview.alreadyAsked += 1;
        else if (skip.bookId !== null) {
          preview.onShelf.push({ key: item.key, title: item.title, mediaKind, bookId: skip.bookId, certain: skip.reason === 'owned' });
        }
      }),
    );
    return preview;
  }

  private assertSendable(payload: CreateBulkRequestPayload, user: RequestUser): void {
    if (payload.items.length === 0) throw new BadRequestException('Pick at least one book');
    if (payload.items.length > MAX_BULK_REQUEST_ITEMS) throw new BadRequestException(`At most ${MAX_BULK_REQUEST_ITEMS} books at a time`);
    if (payload.action === 'complete' && !canGenerateReadAlong(user)) {
      throw new ForbiddenException({
        message: 'Getting a book complete builds its read-along, which this account may not do. Request the formats instead.',
        errorCode: GET_COMPLETE_NEEDS_READ_ALONG_ERROR_CODE,
      });
    }
  }

  async getBatch(batchId: number, user: RequestUser): Promise<BulkRequestBatch> {
    const found = await this.repository.findBatch(batchId);
    if (!found || found.batch.userId !== user.id) throw new NotFoundException('Bulk request not found');
    // Where each request the viewer may open stands now, read with the batch so the sheet follows it after the run.
    const visible = found.items.flatMap((item) =>
      item.halves.filter((half) => half.requestVisible && half.requestId !== null).map((half) => half.requestId!),
    );
    const statuses = await this.repository.findRequestStatuses([...new Set(visible)]);
    return {
      id: found.batch.id,
      action: found.batch.action,
      createdAt: found.batch.createdAt.toISOString(),
      stoppedReason: found.batch.stoppedReason ?? null,
      items: found.items.map((item) => ({
        key: item.payload.key,
        title: item.payload.title,
        status: item.status,
        halves: item.halves.map((half) => ({
          ...presentHalf(half),
          requestStatus:
            half.requestVisible && half.requestId !== null ? ((statuses.get(half.requestId) as BookRequestStatus | undefined) ?? null) : null,
        })),
        completionId: item.completionId,
      })),
    };
  }

  /** Starts working the queue unless it already is. Returns the run, for tests to await. */
  kick(): Promise<void> | null {
    if (this.stopped) return null;
    const startedAt = this.now();
    this.running ??= this.drain()
      .then(
        () => false,
        (error: unknown) => {
          this.logger.warn(
            `[book_request.bulk] [fail] batchId=${this.currentBatchId ?? 'none'} durationMs=${this.now() - startedAt} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" retryMs=${BULK_RETRY_MS} - bulk queue stopped, starting again later`,
          );
          return true;
        },
      )
      .then((retry) => {
        this.running = null;
        if (retry) void this.sleep(BULK_RETRY_MS).then(() => this.kick());
      });
    return this.running;
  }

  private async drain(): Promise<void> {
    while (!this.stopped) {
      const next = await this.repository.nextItem();
      if (!next) {
        // Catches up any batch whose own settle failed after its last book.
        await this.settle().catch((error: unknown) => this.warnSettle(null, error));
        return;
      }
      this.currentBatchId = next.batch.id;
      const requestIds = await this.process(next.batch, next.item);
      this.jobChanges.notify({ type: 'bulk-request', ownerId: next.batch.userId, state: false });
      await this.settle(next.batch.id).catch((error: unknown) => this.warnSettle(next.batch.id, error));
      await this.pace(requestIds);
    }
  }

  /**
   * One line when the last item of a batch is closed, whether it ran to the end or stopped early.
   * Reading the progress for it may fail without stopping the queue or its wait between searches.
   */
  /**
   * One book. A refusal from the request service closes it with that refusal. Anything else is
   * tried again through the queue's own retry, up to a few times, then closed with a plain message
   * and whatever requests it had already made, so a bad book never holds the queue for long. The
   * count lives in memory: a restart gives each book its tries again.
   */
  private async process(batch: BulkBatchRow, item: BulkItemRow): Promise<number[]> {
    const startedAt = this.now();
    const { claimed, batchStarted } = await this.repository.markRunning(item.id, batch.id);
    if (!claimed) return [];
    this.jobChanges.notify({ type: 'bulk-request', ownerId: batch.userId, state: batchStarted });
    try {
      const requestIds = await this.processRunning(batch, item);
      this.forget(item.id);
      return requestIds;
    } catch (error) {
      if (error instanceof CompletionTrackingError) this.made.set(item.id, error.halves);
      const cause = error instanceof CompletionTrackingError ? error.cause : error;
      const errorClass = cause instanceof Error ? cause.name : 'Error';
      const detail = sanitizeLogValue((cause instanceof Error ? cause.message : String(cause)).slice(0, 300));
      if (cause instanceof HttpException && cause.getStatus() < 500 && !(error instanceof CompletionTrackingError)) {
        this.logger.warn(
          `[book_request.bulk_item] [fail] batchId=${batch.id} itemId=${item.id} userId=${batch.userId} durationMs=${this.now() - startedAt} errorClass=${errorClass} error="${detail}" - bulk item refused`,
        );
        await this.finishFailed(batch, item, cause.message.slice(0, 300));
        this.forget(item.id);
        return [];
      }
      const tries = (this.attempts.get(item.id) ?? 0) + 1;
      if (tries < BULK_ITEM_ATTEMPTS) {
        this.attempts.set(item.id, tries);
        this.logger.warn(
          `[book_request.bulk_item] [fail] batchId=${batch.id} itemId=${item.id} userId=${batch.userId} attempt=${tries} durationMs=${this.now() - startedAt} errorClass=${errorClass} error="${detail}" - bulk item will be tried again`,
        );
        throw error;
      }
      const made = this.earlierHalves(item);
      this.logger.warn(
        `[book_request.bulk_item] [fail] batchId=${batch.id} itemId=${item.id} userId=${batch.userId} attempt=${tries} durationMs=${this.now() - startedAt} errorClass=${errorClass} error="${detail}" - bulk item closed after its tries`,
      );
      if (made.length > 0) {
        await this.repository.finishItem(item.id, made, null);
        this.forget(item.id);
        return requestedIds(made);
      }
      await this.finishFailed(batch, item, BULK_ITEM_FAILED_MESSAGE);
      this.forget(item.id);
      return [];
    }
  }

  /** What earlier tries of this item asked for: the row's saved copy, else this run's own. */
  private earlierHalves(item: BulkItemRow): BulkRequestHalfResult[] {
    const saved = item.halves.length > 0 ? item.halves : [];
    return keepEarlier(saved, this.made.get(item.id) ?? saved);
  }

  private forget(itemId: number): void {
    this.attempts.delete(itemId);
    this.made.delete(itemId);
  }

  private finishFailed(batch: BulkBatchRow, item: BulkItemRow, message: string): Promise<void> {
    return this.repository.finishItem(
      item.id,
      kindsFor(batch.action).map((mediaKind) => half(mediaKind, { outcome: 'failed', message })),
      null,
    );
  }

  private async processRunning(batch: BulkBatchRow, item: BulkItemRow): Promise<number[]> {
    const user = await this.auth.findActingUser(batch.userId);
    if (!user) {
      const halves = kindsFor(batch.action).map((mediaKind) =>
        half(mediaKind, { outcome: 'failed', message: 'The requester can no longer sign in' }),
      );
      await this.repository.finishItem(item.id, halves, null);
      return [];
    }

    const outcome = await this.submitItem(batch.action, item.payload, user, this.earlierHalves(item), async (halves) => {
      this.made.set(item.id, halves);
      await this.repository.recordHalves(item.id, halves);
    });
    await this.repository.finishItem(item.id, outcome.halves, outcome.completionId);
    if (outcome.stop) {
      await this.repository.stopBatch(batch.id, 'selfServeLimit', () => stoppedHalves(batch.action, 'selfServeLimit'));
    }
    return requestedIds(outcome.halves);
  }

  /**
   * One book: what is already there is skipped, the rest is asked for, a "complete" is tracked.
   * `earlier` is what earlier tries of this item asked for; `record` saves the requests before the
   * tracking, the step that can still fail once they exist.
   */
  async submitItem(
    action: BulkRequestAction,
    sent: BulkRequestItemPayload,
    user: RequestUser,
    earlier: readonly BulkRequestHalfResult[] = [],
    record?: (halves: BulkRequestHalfResult[]) => Promise<void>,
  ): Promise<ItemOutcome> {
    const payload = await this.withDefaultLanguage(sent, user);
    const kinds = kindsFor(action);
    const availability = await this.requests.checkAvailability(
      kinds.map((kind) => availabilityQuery(payload, kind)),
      user,
    );
    const halves = new Map<BookRequestMediaKind, BulkRequestHalfResult>();
    kinds.forEach((kind, index) => {
      const skip = skipFromAvailability(kind, availability[index]);
      if (skip) halves.set(kind, skip);
    });

    const wanted = kinds.filter((kind) => !halves.has(kind));
    // A half already on the shelf is the book the other half is asked for from, so import pairing
    // links the two as editions once it lands.
    const ownedBookId = [...halves.values()].find((half) => half.reason === 'owned')?.bookId ?? null;
    const sourceBookId = payload.targetBookId ?? ownedBookId;
    let stop = false;

    if (wanted.length === 2 && sourceBookId === null) {
      try {
        const pair = await this.requests.submitPair(
          { ...this.work(payload), ebook: this.destination(payload, 'ebook'), audiobook: this.destination(payload, 'audiobook') },
          user,
        );
        halves.set('ebook', halfFromSubmit('ebook', pair.ebook, user.id));
        halves.set('audiobook', halfFromSubmit('audiobook', pair.audiobook, user.id));
      } catch {
        // A refusal of the pair refuses both halves; each is asked for alone to learn which one.
      }
    }
    for (const kind of wanted) {
      if (halves.has(kind) || stop) continue;
      try {
        const result = await this.requests.submit(
          {
            ...this.work(payload),
            ...this.destination(payload, kind),
            mediaKind: kind,
            ...(sourceBookId !== null ? { targetBookId: sourceBookId, fromBookPage: true } : {}),
          },
          user,
        );
        halves.set(kind, halfFromSubmit(kind, result, user.id));
      } catch (error) {
        const refused = halfFromError(kind, error);
        if (refused.half.reason === 'owned' && refused.half.bookId === null) refused.half.bookId = sourceBookId;
        halves.set(kind, refused.half);
        stop ||= refused.stop;
      }
    }
    for (const kind of kinds) if (!halves.has(kind)) halves.set(kind, half(kind, { reason: 'selfServeLimit' }));

    const ordered = keepEarlier(
      earlier,
      kinds.map((kind) => halves.get(kind)!),
    );
    await record?.(ordered);
    const completionId =
      action === 'complete'
        ? await this.startCompletion(payload, ordered, user).catch((error: unknown) => {
            throw new CompletionTrackingError(ordered, error);
          })
        : null;
    return { halves: ordered, completionId, stop };
  }

  /**
   * A "complete" is tracked only when each half is either on the shelf or has a request to follow
   * that the requester made or joined: somebody else's request is never followed or shown.
   */
  private async startCompletion(payload: BulkRequestItemPayload, halves: BulkRequestHalfResult[], user: RequestUser): Promise<number | null> {
    const side = (kind: BookRequestMediaKind) => {
      const found = halves.find((half) => half.mediaKind === kind);
      if (!found) return null;
      if (found.reason === 'owned' && found.bookId !== null) return { requestId: null, bookId: found.bookId };
      if (found.requestId !== null && found.requestVisible) return { requestId: found.requestId, bookId: null };
      return null;
    };
    const ebook = side('ebook');
    const audiobook = side('audiobook');
    if (!ebook || !audiobook) return null;
    return this.completions.start({ userId: user.id, title: payload.title, ebook, audiobook });
  }

  /** A book that names no language is asked for in the requester's default one, as the request form does. */
  private async withDefaultLanguage(payload: BulkRequestItemPayload, user: RequestUser): Promise<BulkRequestItemPayload> {
    if (payload.language?.trim()) return payload;
    const { defaultLanguage } = await this.preferences.getBookRequestPreferences(user.id);
    return defaultLanguage ? { ...payload, language: defaultLanguage } : payload;
  }

  /** Only what was picked, so a format with no pick keeps the instance default. */
  private destination(payload: BulkRequestItemPayload, kind: BookRequestMediaKind) {
    const picked = payload.destinations?.[kind];
    return {
      ...(picked?.targetLibraryId ? { targetLibraryId: picked.targetLibraryId } : {}),
      ...(picked?.targetFolderId ? { targetFolderId: picked.targetFolderId } : {}),
      ...(picked?.preferredFormats?.length ? { preferredFormats: picked.preferredFormats } : {}),
    };
  }

  private work(payload: BulkRequestItemPayload) {
    return {
      title: payload.title,
      ...(payload.subtitle ? { subtitle: payload.subtitle } : {}),
      ...(payload.authors?.length ? { authors: payload.authors } : {}),
      ...(payload.seriesName ? { seriesName: payload.seriesName } : {}),
      ...(payload.seriesIndex !== undefined ? { seriesIndex: payload.seriesIndex } : {}),
      ...(payload.isbn10 ? { isbn10: payload.isbn10 } : {}),
      ...(payload.isbn13 ? { isbn13: payload.isbn13 } : {}),
      ...(payload.publishedYear !== undefined ? { publishedYear: payload.publishedYear } : {}),
      ...(payload.language ? { language: payload.language } : {}),
      ...(payload.coverUrl ? { coverUrl: payload.coverUrl } : {}),
      ...(payload.providerKey ? { providerKey: payload.providerKey } : {}),
      ...(payload.providerId ? { providerId: payload.providerId } : {}),
    };
  }

  /**
   * Holds the queue after a book: never less than the floor, then for as long as one of its
   * requests is still searching, up to the ceiling.
   */
  private async pace(requestIds: number[]): Promise<void> {
    if (requestIds.length === 0) return;
    const deadline = this.now() + BULK_MAX_WAIT_MS;
    await this.sleep(BULK_MIN_GAP_MS);
    while (!this.stopped && this.now() < deadline) {
      const statuses = await this.repository.findRequestStatuses(requestIds);
      if (![...statuses.values()].includes('searching')) return;
      await this.sleep(BULK_POLL_MS);
    }
  }
}
