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
import { GET_COMPLETE_NEEDS_READ_ALONG_ERROR_CODE, MAX_BULK_REQUEST_ITEMS, parseSeriesIndex } from '@bookorbit/types';
import type {
  BookRequestMediaKind,
  BulkRequestAction,
  BulkRequestBatch,
  BulkRequestHalfResult,
  BulkRequestItemPayload,
  CreateBulkRequestPayload,
} from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { isDatabaseUnreachable } from '../../common/utils/db-error.utils';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { withDeadline } from '../../common/utils/with-deadline.utils';
import { AuthService } from '../auth/auth.service';
import { BookRequestService } from '../book-request/book-request.service';
import { canGenerateReadAlong } from '../read-aloud/read-aloud-presenter.service';
import { UserPreferencesService } from '../user-preferences/user-preferences.service';
import { BookCompletionService } from './book-completion.service';
import { BookRequestBulkRepository, type BulkBatchRow, type BulkItemRow } from './book-request-bulk.repository';
import {
  availabilityQuery,
  half,
  halfFromError,
  halfFromSubmit,
  ENDED_REQUEST_STATUSES,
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
/** How long the queue waits out the database being unreachable for one book before that book's tries count again. */
export const BULK_OUTAGE_LIMIT_MS = 24 * 60 * 60_000;
/** After this long waiting out one outage, each line about it is an error, so it is seen. */
export const BULK_OUTAGE_ALERT_MS = 10 * 60_000;
/** How long reading a batch's progress for its end-of-batch line may take before the queue goes on without it. */
export const BULK_PROGRESS_DEADLINE_MS = 10_000;
/** What the batch owner reads for such a book: the error itself only goes to the log. */
export const BULK_ITEM_FAILED_MESSAGE = 'This book could not be asked for. Try again later.';

/** A try stopped after some of its requests went out: they are kept whatever happens next. */
class ItemInterruptedError extends Error {
  constructor(
    readonly halves: BulkRequestHalfResult[],
    readonly cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = cause instanceof Error ? cause.name : 'Error';
  }
}

/** The request service saying no to this book, as opposed to failing to answer. */
function isRefusal(error: unknown): error is HttpException {
  return error instanceof HttpException && error.getStatus() < 500;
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
  /** Items whose row could not be closed: every other book goes first, then they are tried again after a rest. */
  private readonly aside = new Set<number>();
  /** When the database first went out of reach for the queue, cleared once any item gets an answer. Kept on the open batches too. */
  private outageSince: number | null = null;
  /** Whether the clock a former run of the server stored has been read. */
  private outageRead = false;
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
  ) {}

  onApplicationBootstrap(): void {
    void this.kick();
  }

  onModuleDestroy(): void {
    this.stopped = true;
  }

  async enqueue(payload: CreateBulkRequestPayload, user: RequestUser): Promise<BulkRequestBatch> {
    if (payload.items.length === 0) throw new BadRequestException('Pick at least one book');
    if (payload.items.length > MAX_BULK_REQUEST_ITEMS) throw new BadRequestException(`At most ${MAX_BULK_REQUEST_ITEMS} books at a time`);
    if (payload.action === 'complete' && !canGenerateReadAlong(user)) {
      throw new ForbiddenException({
        message: 'Getting a book complete builds its read-along, which this account may not do. Request the formats instead.',
        errorCode: GET_COMPLETE_NEEDS_READ_ALONG_ERROR_CODE,
      });
    }
    const batchId = await this.repository.createBatch(
      user.id,
      payload.action,
      payload.items,
      this.outageSince === null ? null : new Date(this.outageSince),
    );
    this.logger.log(
      `[book_request.bulk] [start] batchId=${batchId} userId=${user.id} action=${payload.action} items=${payload.items.length} - bulk request queued`,
    );
    void this.kick();
    return this.getBatch(batchId, user);
  }

  async getBatch(batchId: number, user: RequestUser): Promise<BulkRequestBatch> {
    const found = await this.repository.findBatch(batchId);
    if (!found || found.batch.userId !== user.id) throw new NotFoundException('Bulk request not found');
    return {
      id: found.batch.id,
      action: found.batch.action,
      createdAt: found.batch.createdAt.toISOString(),
      stoppedReason: found.batch.stoppedReason ?? null,
      items: found.items.map((item) => ({
        key: item.payload.key,
        title: item.payload.title,
        status: item.status,
        halves: item.halves.map(presentHalf),
        completionId: item.completionId,
      })),
    };
  }

  /** Starts working the queue unless it already is. Returns the run, for tests to await. */
  kick(): Promise<void> | null {
    if (this.stopped) return null;
    const startedAt = this.now();
    this.running ??= this.drain()
      .catch((error: unknown) => {
        this.logger.warn(
          `[book_request.bulk] [fail] batchId=${this.currentBatchId ?? 'none'} durationMs=${this.now() - startedAt} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" retryMs=${BULK_RETRY_MS} - bulk queue stopped, starting again later`,
        );
        return true;
      })
      .then((retry) => {
        this.running = null;
        if (retry) void this.sleep(BULK_RETRY_MS).then(() => this.kick());
      });
    return this.running;
  }

  /** Works the queue until nothing is left. True when items set aside are left to try again after a rest. */
  private async drain(): Promise<boolean> {
    if (!this.outageRead) {
      this.outageSince = (await this.repository.findOutageSince())?.getTime() ?? null;
      this.outageRead = true;
    }
    while (!this.stopped) {
      const next = await this.repository.nextItem([...this.aside]);
      if (!next) {
        await this.endOutage();
        const retry = this.aside.size > 0;
        this.aside.clear();
        return retry;
      }
      this.currentBatchId = next.batch.id;
      const requestIds = await this.process(next.batch, next.item);
      await this.logBatchEnd(next.batch);
      await this.pace(requestIds);
    }
    return false;
  }

  /**
   * One line when the last item of a batch is closed, whether it ran to the end or stopped early.
   * Reading the progress for it may fail without stopping the queue or its wait between searches.
   */
  private async logBatchEnd(batch: BulkBatchRow): Promise<void> {
    let progress: Awaited<ReturnType<BookRequestBulkRepository['batchProgress']>>;
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), BULK_PROGRESS_DEADLINE_MS).unref();
    try {
      progress = await withDeadline(
        Promise.resolve(this.repository.batchProgress(batch.id)),
        deadline.signal,
        () => new Error(`batch progress not read within ${BULK_PROGRESS_DEADLINE_MS} ms`),
      );
    } catch (error) {
      this.logger.warn(
        `[book_request.bulk] [fail] batchId=${batch.id} durationMs=${this.now() - batch.createdAt.getTime()} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - batch progress not read, end of batch not logged`,
      );
      return;
    } finally {
      clearTimeout(timer);
    }
    const { open, stoppedReason } = progress;
    if (open > 0) return;
    this.logger.log(
      `[book_request.bulk] [end] batchId=${batch.id} userId=${batch.userId} action=${batch.action} durationMs=${this.now() - batch.createdAt.getTime()} reason=${stoppedReason ?? 'done'} - bulk request finished`,
    );
  }

  /**
   * One book. A refusal from the request service closes it with that refusal. The database being
   * out of reach is not the book's fault: the queue rests and tries the same book again without
   * counting it, up to a long limit for the whole queue so a state that never clears cannot hold every
   * batch: past it, each book gets the few tries below until the database answers. Anything
   * else is tried again through the queue's own retry, up to a few times, then closed with a plain
   * message and whatever requests it had already made, so a bad book never holds the queue for long.
   * The counts live in memory: a restart gives each book its tries again, while the outage limit is
   * stored and goes on where it was.
   */
  private async process(batch: BulkBatchRow, item: BulkItemRow): Promise<number[]> {
    const startedAt = this.now();
    try {
      await this.repository.markRunning(item.id);
      const requestIds = await this.processRunning(batch, item);
      await this.endOutage();
      this.forget(item.id);
      return requestIds;
    } catch (error) {
      if (error instanceof ItemInterruptedError) this.made.set(item.id, error.halves);
      const cause = error instanceof ItemInterruptedError ? error.cause : error;
      const errorClass = cause instanceof Error ? cause.name : 'Error';
      const detail = sanitizeLogValue((cause instanceof Error ? cause.message : String(cause)).slice(0, 300));
      if (isRefusal(cause) && !(error instanceof ItemInterruptedError)) {
        this.logger.warn(
          `[book_request.bulk_item] [fail] batchId=${batch.id} itemId=${item.id} userId=${batch.userId} durationMs=${this.now() - startedAt} errorClass=${errorClass} error="${detail}" - bulk item refused`,
        );
        const requestIds = await this.finishFailed(batch, item, cause.message.slice(0, 300));
        await this.endOutage();
        return requestIds;
      }
      if (isDatabaseUnreachable(cause)) {
        this.outageSince ??= startedAt;
        // Saved on every try: the database is failing, so an earlier save may not have held.
        await this.repository.markOutage(new Date(this.outageSince)).catch(() => undefined);
        const waitedMs = this.now() - this.outageSince;
        if (waitedMs < BULK_OUTAGE_LIMIT_MS) {
          const line = `[book_request.bulk_item] [fail] batchId=${batch.id} itemId=${item.id} userId=${batch.userId} durationMs=${this.now() - startedAt} waitedMs=${waitedMs} errorClass=${errorClass} error="${detail}" - database out of reach, bulk item kept for when it is back`;
          if (waitedMs >= BULK_OUTAGE_ALERT_MS) this.logger.error(line);
          else this.logger.warn(line);
          throw error;
        }
      } else {
        await this.endOutage();
      }
      const tries = (this.attempts.get(item.id) ?? 0) + 1;
      if (tries < BULK_ITEM_ATTEMPTS) {
        this.attempts.set(item.id, tries);
        this.logger.warn(
          `[book_request.bulk_item] [fail] batchId=${batch.id} itemId=${item.id} userId=${batch.userId} attempt=${tries} durationMs=${this.now() - startedAt} errorClass=${errorClass} error="${detail}" - bulk item will be tried again`,
        );
        throw error;
      }
      const requestIds = await this.finishFailed(batch, item, BULK_ITEM_FAILED_MESSAGE);
      this.logger.warn(
        `[book_request.bulk_item] [fail] batchId=${batch.id} itemId=${item.id} userId=${batch.userId} attempt=${tries} durationMs=${this.now() - startedAt} errorClass=${errorClass} error="${detail}" - bulk item given up after its tries`,
      );
      return requestIds;
    }
  }

  /**
   * What earlier tries of this item asked for: what they saved, and any request the item made whose
   * answer never arrived. A failed lookup fails the try, so nothing is asked for twice.
   */
  private async earlierHalves(item: BulkItemRow): Promise<BulkRequestHalfResult[]> {
    const halves = new Map(this.savedHalves(item).map((known) => [known.mediaKind, known]));
    for (const { id, mediaKind } of await this.repository.findItemRequests(item.id)) {
      const known = halves.get(mediaKind);
      if (known?.outcome === 'requested' && known.requestId !== null && known.requestId >= id) continue;
      halves.set(mediaKind, half(mediaKind, { outcome: 'requested', requestId: id, requestVisible: true }));
    }
    return [...halves.values()];
  }

  /** The row's saved copy, else this run's own. */
  private savedHalves(item: BulkItemRow): BulkRequestHalfResult[] {
    return keepEarlier(item.halves, this.made.get(item.id) ?? item.halves);
  }

  /** Cleared on every answer, so a clock that could not be cleared before, or that a new batch took meanwhile, goes too. */
  private async endOutage(): Promise<void> {
    this.outageSince = null;
    await this.repository.clearOutage().catch(() => undefined);
  }

  private forget(itemId: number): void {
    this.attempts.delete(itemId);
    this.made.delete(itemId);
  }

  /**
   * Closes an item that could not be finished, keeping every request its tries made. Returns those
   * requests. When they cannot be read, a request may exist that nobody knows of, so the rest is
   * closed as unconfirmed, never as failed. When the row itself cannot be written, the item steps
   * aside so the other books go on. Only the database being out of reach stops the queue.
   */
  private async finishFailed(batch: BulkBatchRow, item: BulkItemRow, message: string): Promise<number[]> {
    let halves: BulkRequestHalfResult[];
    try {
      halves = this.closedHalves(batch, await this.withoutEnded(await this.earlierHalves(item)), { outcome: 'failed', message });
    } catch (error) {
      if (isDatabaseUnreachable(error)) throw error;
      halves = this.closedHalves(batch, this.savedHalves(item), { reason: 'unconfirmed' });
    }
    try {
      await this.repository.finishItem(item.id, halves, null);
      this.forget(item.id);
    } catch (error) {
      if (isDatabaseUnreachable(error)) throw error;
      this.aside.add(item.id);
      this.logger.error(
        `[book_request.bulk_item] [fail] batchId=${batch.id} itemId=${item.id} userId=${batch.userId} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue((error instanceof Error ? error.message : String(error)).slice(0, 300))}" - bulk item could not be closed, set aside until the other books are done`,
      );
    }
    return requestedIds(halves);
  }

  /** Every half of a closed item: what its tries made, and the rest closed as `rest` says. */
  private closedHalves(batch: BulkBatchRow, made: BulkRequestHalfResult[], rest: Partial<BulkRequestHalfResult>): BulkRequestHalfResult[] {
    return kindsFor(batch.action).map((mediaKind) => made.find((kept) => kept.mediaKind === mediaKind) ?? half(mediaKind, rest));
  }

  private async processRunning(batch: BulkBatchRow, item: BulkItemRow): Promise<number[]> {
    const earlier = await this.earlierHalves(item);
    const user = await this.auth.findActingUser(batch.userId);
    if (!user) {
      // What an earlier try already asked for stays the item's record, and its search is still waited for.
      const live = await this.withoutEnded(earlier);
      const halves = kindsFor(batch.action).map(
        (mediaKind) =>
          live.find((made) => made.mediaKind === mediaKind && made.outcome !== 'failed') ??
          half(mediaKind, { outcome: 'failed', message: 'The requester can no longer sign in' }),
      );
      await this.repository.finishItem(item.id, halves, null);
      return requestedIds(halves);
    }

    const outcome = await this.submitItem(
      batch.action,
      item.payload,
      user,
      earlier,
      async (halves) => {
        this.made.set(item.id, halves);
        await this.repository.recordHalves(item.id, halves);
      },
      item.id,
    );
    await this.repository.finishItem(item.id, outcome.halves, outcome.completionId);
    if (outcome.stop) {
      await this.repository.stopBatch(batch.id, 'selfServeLimit', () => stoppedHalves(batch.action, 'selfServeLimit'));
    }
    return requestedIds(outcome.halves);
  }

  /**
   * One book: what is already there is skipped, the rest is asked for, a "complete" is tracked.
   * `earlier` is what earlier tries of this item asked for; `record` saves the requests before the
   * tracking, the step that can still fail once they exist. `itemId` is written on every request made,
   * so the item finds it again when its answer never arrives.
   */
  async submitItem(
    action: BulkRequestAction,
    sent: BulkRequestItemPayload,
    user: RequestUser,
    earlier: readonly BulkRequestHalfResult[] = [],
    record?: (halves: BulkRequestHalfResult[]) => Promise<void>,
    itemId?: number,
  ): Promise<ItemOutcome> {
    const payload = await this.withDefaultLanguage(sent, user);
    const kinds = kindsFor(action);
    // Read before anything is asked for: a failed read then never loses a request this try made.
    const ended = await this.endedRequests(earlier);
    const live = earlier.filter((before) => before.requestId === null || !ended.has(before.requestId));
    const availability = await this.requests.checkAvailability(
      kinds.map((kind) => availabilityQuery(payload, kind)),
      user,
    );
    const halves = new Map<BookRequestMediaKind, BulkRequestHalfResult>();
    kinds.forEach((kind, index) => {
      const skip = skipFromAvailability(kind, availability[index]);
      // The item's own request may be out of sight of the check, once its book is in a library the requester cannot read.
      const own = live.find((before) => before.mediaKind === kind && before.outcome === 'requested');
      const known = skip ?? own;
      if (known) halves.set(kind, known);
    });

    const wanted = kinds.filter((kind) => !halves.has(kind));
    // A half already on the shelf is the book the other half is asked for from, so import pairing
    // links the two as editions once it lands.
    const ownedBookId = [...halves.values()].find((half) => half.reason === 'owned')?.bookId ?? null;
    const sourceBookId = payload.targetBookId ?? ownedBookId;
    let stop = false;
    const origin = itemId === undefined ? {} : { bulkItemId: itemId };

    if (wanted.length === 2 && sourceBookId === null) {
      try {
        const pair = await this.requests.submitPair(
          { ...this.work(payload), ...origin, ebook: this.destination(payload, 'ebook'), audiobook: this.destination(payload, 'audiobook') },
          user,
        );
        halves.set('ebook', halfFromSubmit('ebook', pair.ebook, user.id));
        halves.set('audiobook', halfFromSubmit('audiobook', pair.audiobook, user.id));
      } catch (error) {
        // Each half is then asked for alone, to learn which one failed; one the pair already made is joined.
        if (isDatabaseUnreachable(error)) throw new ItemInterruptedError(live, error);
      }
    }
    const failures: unknown[] = [];
    for (const kind of wanted) {
      if (halves.has(kind) || stop) continue;
      try {
        const result = await this.requests.submit(
          {
            ...this.work(payload),
            ...origin,
            ...this.destination(payload, kind),
            mediaKind: kind,
            ...(sourceBookId !== null ? { targetBookId: sourceBookId, fromBookPage: true } : {}),
          },
          user,
        );
        halves.set(kind, halfFromSubmit(kind, result, user.id));
      } catch (error) {
        if (!isRefusal(error)) {
          failures.push(error);
          // With the database gone the other half would only fail too; any other failure is this half's alone.
          if (isDatabaseUnreachable(error)) break;
          continue;
        }
        const refused = halfFromError(kind, error);
        if (refused.half.reason === 'owned' && refused.half.bookId === null) refused.half.bookId = sourceBookId;
        halves.set(kind, refused.half);
        stop ||= refused.stop;
      }
    }
    if (failures.length > 0) {
      const sofar = kinds.flatMap((done) => halves.get(done) ?? live.find((before) => before.mediaKind === done) ?? []);
      const partial = keepEarlier(live, sofar);
      // The save goes to the same database: its failure must not replace what was sent without an answer.
      if (partial.length > 0) await record?.(partial).catch(() => undefined);
      throw new ItemInterruptedError(partial, failures.find(isDatabaseUnreachable) ?? failures[0]);
    }
    for (const kind of kinds) if (!halves.has(kind)) halves.set(kind, half(kind, { reason: 'selfServeLimit' }));

    const ordered = keepEarlier(
      earlier,
      kinds.map((kind) => halves.get(kind)!),
      ended,
    );
    await record?.(ordered);
    const completionId =
      action === 'complete'
        ? await this.startCompletion(payload, ordered, user).catch((error: unknown) => {
            throw new ItemInterruptedError(ordered, error);
          })
        : null;
    return { halves: ordered, completionId, stop };
  }

  /** The halves of a book about to be closed, less those whose request will never bring it. */
  private async withoutEnded(halves: BulkRequestHalfResult[]): Promise<BulkRequestHalfResult[]> {
    const ended = await this.endedRequests(halves);
    return halves.filter((made) => made.requestId === null || !ended.has(made.requestId));
  }

  /** Which of the requests earlier tries made have since ended or been deleted, so a retry no longer follows them. */
  private async endedRequests(earlier: readonly BulkRequestHalfResult[]): Promise<Set<number>> {
    const ids = requestedIds([...earlier]);
    const statuses = await this.repository.findRequestStatuses(ids);
    return new Set(
      ids.filter((id) => {
        const status = statuses.get(id);
        return status === undefined || ENDED_REQUEST_STATUSES.has(status);
      }),
    );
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
    const seriesIndex = parseSeriesIndex(payload.seriesIndex);
    return {
      title: payload.title,
      ...(payload.subtitle ? { subtitle: payload.subtitle } : {}),
      ...(payload.authors?.length ? { authors: payload.authors } : {}),
      ...(payload.seriesName ? { seriesName: payload.seriesName } : {}),
      ...(seriesIndex !== null ? { seriesIndex } : {}),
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
