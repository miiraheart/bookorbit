import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { READ_ALOUD_LANGUAGE_REQUIRED_ERROR, READ_ALOUD_QUARTZNET_LANGUAGES, type BookCompletion, type BookRequestStatus } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { AuthService } from '../auth/auth.service';
import { BookService } from '../book/book.service';
import { BookLinkService, canEditBookLinks, type SameWorkLinkOutcome } from '../book-link/book-link.service';
import { canGenerateReadAlong } from '../read-aloud/read-aloud-presenter.service';
import { ReadAloudPairService } from '../read-aloud-pairs/read-aloud-pair.service';
import { ReadAloudPairsRepository } from '../read-aloud-pairs/read-aloud-pairs.repository';
import { ReadAlongPairBuildService } from '../read-aloud-pairs/read-along-pair-build.service';
import { BookCompletionRepository, type CompletionRow } from './book-completion.repository';
import {
  LINK_SKIPPED_NO_ACCESS,
  LINK_SKIPPED_NO_PERMISSION,
  nextCompletionStep,
  NO_PERMISSION_READ_ALONG,
  readAlongProgress,
  PAIR_CHANGED,
  type CompletionSnapshot,
} from './completion-steps';

const TICK_MS = 60_000;

function pairedAtOf(value: string): Date | null {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function errorCodeOf(error: BadRequestException): string | null {
  const body = error.getResponse();
  return typeof body === 'object' && body !== null && typeof (body as { errorCode?: unknown }).errorCode === 'string'
    ? (body as { errorCode: string }).errorCode
    : null;
}
/** How often a pair or read-along that was refused is tried again, in case a person fixed the cause. */
const RETRY_REFUSED_MS = 6 * 60 * 60_000;
/** Link refusals this service met itself, as opposed to import pairing's: tried again on the slow clock. */
const LINK_REFUSALS_OF_THIS_SERVICE = new Set(['NOT_LINKED_GROUP_FULL', 'NOT_LINKED_LINKED_ELSEWHERE']);
/** Still under way a month after it was asked for: given up, so the page stops showing it as running. */
export const COMPLETION_EXPIRED = 'EXPIRED';

export interface CompletionStart {
  userId: number;
  title: string;
  ebook: { requestId: number | null; bookId: number | null };
  audiobook: { requestId: number | null; bookId: number | null };
}

const READ_ALONG_LANGUAGES = new Set<string>(READ_ALOUD_QUARTZNET_LANGUAGES);

/**
 * Follows each "complete" from its requests to a read-along. Every step reads the requests, the
 * link, the pair and the job afresh, so nothing is lost across a restart. Linking is left to import
 * pairing; a refusal there, a pair that cannot be made, or a read-along that cannot be queued stops
 * the "complete" with its reason, for a person to look at.
 */
@Injectable()
export class BookCompletionService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(BookCompletionService.name);
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  /** When the advance of each row began, for the durations its log lines carry. */
  private readonly advanceStarts = new WeakMap<CompletionRow, number>();
  now = () => new Date();

  constructor(
    private readonly repository: BookCompletionRepository,
    private readonly auth: AuthService,
    private readonly pairs: ReadAloudPairService,
    private readonly pairStore: ReadAloudPairsRepository,
    private readonly builds: ReadAlongPairBuildService,
    private readonly links: BookLinkService,
    private readonly books: BookService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.advanceAll(), TICK_MS);
    this.timer.unref();
    void this.advanceAll();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async start(start: CompletionStart): Promise<number> {
    const startedAt = Date.now();
    const open = await this.repository.findOpenMatching(start.userId, { ebook: start.ebook, audiobook: start.audiobook });
    if (open) return open.id;
    const id = await this.repository.create({
      userId: start.userId,
      title: start.title.slice(0, 500),
      ebookRequestId: start.ebook.requestId,
      ebookBookId: start.ebook.bookId,
      audiobookRequestId: start.audiobook.requestId,
      audiobookBookId: start.audiobook.bookId,
    });
    this.logger.log(
      `[book_completion.start] [end] completionId=${id} userId=${start.userId} durationMs=${Date.now() - startedAt} - book completion tracked`,
    );
    const row = await this.repository.findById(id);
    if (row) await this.advance(row);
    return id;
  }

  async list(user: RequestUser): Promise<BookCompletion[]> {
    return this.present(await this.repository.findRecent(user.id, 50), user);
  }

  /** One pass over every open "complete". Runs alone: a slow pass is never overlapped by the next tick. */
  advanceAll(): Promise<void> {
    const startedAt = Date.now();
    this.running ??= (async () => {
      const expired = await this.repository.expireStale(COMPLETION_EXPIRED);
      if (expired.length > 0) {
        this.logger.log(
          `[book_completion.expire] [end] count=${expired.length} completionIds=${expired.join(',')} durationMs=${Date.now() - startedAt} - book completions given up after 30 days`,
        );
      }
      for (const row of await this.repository.findOpen()) await this.advance(row);
    })()
      .catch((error: unknown) => this.warn('advance_all', null, error, startedAt))
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }

  async advance(row: CompletionRow): Promise<void> {
    const startedAt = Date.now();
    this.advanceStarts.set(row, startedAt);
    try {
      await this.step(row);
    } catch (error) {
      this.warn('advance', row.id, error, startedAt);
    }
  }

  private advanceMs(row: CompletionRow): number {
    return Date.now() - (this.advanceStarts.get(row) ?? Date.now());
  }

  private async step(row: CompletionRow): Promise<void> {
    const user = await this.auth.findActingUser(row.userId);
    const snapshot = await this.snapshot(row, user);
    const step = nextCompletionStep(snapshot);

    if (step.kind === 'wait') {
      const both = step.ebookBookId !== null && step.audiobookBookId !== null;
      await this.save(row, {
        state: step.state,
        reason: null,
        ebookBookId: step.ebookBookId,
        audiobookBookId: step.audiobookBookId,
        ...(both && !row.bothLandedAt ? { bothLandedAt: snapshot.now } : {}),
      });
      return;
    }
    if (step.kind === 'settle') {
      await this.save(row, { state: step.state, reason: step.reason, readAlongJobId: step.jobId ?? row.readAlongJobId });
      return;
    }

    // An account that can no longer be used is said as such before anything is made on its behalf;
    // waiting for requests and following a job already started go on above without it.
    if (!user) {
      await this.save(row, { state: 'attention', reason: 'USER_UNAVAILABLE' });
      return;
    }
    if (this.refusedRecently(row, snapshot.now)) return;
    const ids = { ebookBookId: step.ebookBookId, audiobookBookId: step.audiobookBookId };
    if (step.kind === 'link') {
      let outcome: SameWorkLinkOutcome;
      try {
        outcome = await this.links.linkSameWorkAs(step.ebookBookId, step.audiobookBookId, user);
      } catch (error) {
        // A book or a group member this person cannot edit: the same refusal as linking by hand, and
        // pairing needs no link, so it is skipped and said, the rest goes on.
        // Access changed between the check and the write: the next pass reads the skip afresh.
        if (error instanceof ForbiddenException || error instanceof NotFoundException || error instanceof ConflictException) {
          await this.save(row, { ...ids, state: 'linking', reason: null });
          return;
        }
        await this.save(row, { ...ids, state: 'attention', reason: this.refusal(row, 'LINK_REFUSED', error) }, true);
        return;
      }
      if (outcome === 'group_full') await this.save(row, { ...ids, state: 'attention', reason: 'NOT_LINKED_GROUP_FULL' }, true);
      else if (outcome === 'linked_elsewhere') await this.save(row, { ...ids, state: 'attention', reason: 'NOT_LINKED_LINKED_ELSEWHERE' }, true);
      else await this.save(row, { ...ids, state: 'linking', reason: null });
      return;
    }
    const epubFileId = snapshot.epubFileId;
    if (epubFileId === null) {
      await this.save(row, { ...ids, state: 'attention', reason: 'NO_PLAIN_EPUB' }, true);
      return;
    }

    if (step.kind === 'pair') {
      const stored = snapshot.storedPairEbookBookId;
      const replaces = stored !== null && stored !== step.ebookBookId ? stored : null;
      const pairIds = `completionId=${row.id} audiobookBookId=${step.audiobookBookId} ebookBookId=${step.ebookBookId} replacesEbookBookId=${replaces ?? 'none'}`;
      this.logger.log(`[book_completion.pair] [start] ${pairIds} - pairing for read-along`);
      try {
        await this.pairs.pair(step.audiobookBookId, { ebookBookId: step.ebookBookId, ebookFileId: epubFileId, ...snapshot.keptLanguage }, user, {
          expected: { ebookBookId: stored, pairedAt: snapshot.storedPairedAt },
        });
        await this.save(row, { ...ids, state: 'pairing', reason: step.note });
        this.logger.log(
          `[book_completion.pair] [end] ${pairIds} durationMs=${this.advanceMs(row)} replaced=${replaces !== null} - paired for read-along`,
        );
      } catch (error) {
        this.logger.log(
          `[book_completion.pair] [fail] ${pairIds} durationMs=${this.advanceMs(row)} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - pairing refused`,
        );
        // The pair changed since it was read: the next pass decides afresh.
        if (error instanceof ConflictException) return;
        await this.save(row, { ...ids, state: 'attention', reason: this.refusal(row, 'PAIR_REFUSED', error) }, true);
      }
      return;
    }

    try {
      const job = await this.builds.build({ audiobookBookId: step.audiobookBookId, ebookBookId: step.ebookBookId, ebookFileId: epubFileId }, user);
      await this.save(row, { ...ids, state: 'building', reason: step.note, readAlongJobId: job.id });
      this.logger.log(`[book_completion.build] [end] completionId=${row.id} jobId=${job.id} durationMs=${this.advanceMs(row)} - read-along queued`);
    } catch (error) {
      // Another job for the book (the automatic build, or one started by hand) is followed next pass.
      if (error instanceof ConflictException) return;
      // A worker that is down is waited for, not reported: the next pass tries again.
      if (error instanceof ServiceUnavailableException) {
        await this.save(row, { ...ids, state: 'pairing', reason: 'WORKER_UNAVAILABLE' });
        return;
      }
      await this.save(row, { ...ids, state: 'attention', reason: this.refusal(row, 'READ_ALONG_REFUSED', error) }, true);
    }
  }

  /** The ebook the audiobook is paired with, where it is now: one merged into another book is that book, one deleted is no pair to keep. */
  private async livePairedEbook(pairedEbookBookId: number | null, ebookBookId: number | null): Promise<number | null> {
    if (pairedEbookBookId === null || pairedEbookBookId === ebookBookId) return pairedEbookBookId;
    return this.pairStore.currentBookId(pairedEbookBookId);
  }

  /** The EPUB the stored pair reads, followed through a merge or rescan: read-alongs are only ever made from that one. */
  private async pairedEpubFileId(audiobookBookId: number, ebookBookId: number): Promise<number | null> {
    const [stored] = await this.pairStore.resolvePairs([audiobookBookId]);
    return stored?.state === 'ok' && stored.pair.ebookBookId === ebookBookId ? stored.pair.ebookFileId : null;
  }

  private async snapshot(
    row: CompletionRow,
    user: RequestUser | null,
  ): Promise<
    CompletionSnapshot & {
      epubFileId: number | null;
      storedPairEbookBookId: number | null;
      storedPairedAt: string | null;
      keptLanguage: { language?: string };
    }
  > {
    const requestIds = [row.ebookRequestId, row.audiobookRequestId].filter((id): id is number => id !== null);
    const requests = await this.repository.findRequests(requestIds);
    const ebookRequest = row.ebookRequestId !== null ? (requests.get(row.ebookRequestId) ?? null) : null;
    const audiobookRequest = row.audiobookRequestId !== null ? (requests.get(row.audiobookRequestId) ?? null) : null;
    const ebookBookId = row.ebookBookId ?? (ebookRequest?.status === 'available' ? ebookRequest.matchedBookId : null);
    const audiobookBookId = row.audiobookBookId ?? (audiobookRequest?.status === 'available' ? audiobookRequest.matchedBookId : null);
    const both = ebookBookId !== null && audiobookBookId !== null;
    const [linked, store, plainEpubFileId] = await Promise.all([
      both ? this.repository.areLinked(ebookBookId, audiobookBookId) : Promise.resolve(false),
      audiobookBookId !== null ? this.pairStore.read() : Promise.resolve(null),
      ebookBookId !== null ? this.repository.findPlainEpubFileId(ebookBookId) : Promise.resolve(null),
    ]);
    const pair = audiobookBookId !== null ? store?.pairs[String(audiobookBookId)] : undefined;
    const pairedEbookBookId = await this.livePairedEbook(pair?.ebookBookId ?? null, ebookBookId);
    const pairedHere = both && ebookBookId !== audiobookBookId && pairedEbookBookId === ebookBookId;
    const pairedFileId = pairedHere ? await this.pairedEpubFileId(audiobookBookId, ebookBookId) : null;
    const epubFileId = pairedFileId ?? plainEpubFileId;
    const pairFileLost = pairedHere && pairedFileId === null;
    const job =
      audiobookBookId !== null && epubFileId !== null ? await this.repository.findLatestJob(audiobookBookId, row.createdAt, epubFileId) : null;
    const readAlongMade = both && epubFileId !== null ? await this.builds.hasReadAlongFrom(audiobookBookId, epubFileId) : false;
    return {
      ebookBookId: row.ebookBookId,
      audiobookBookId: row.audiobookBookId,
      ebookRequest,
      audiobookRequest,
      linked,
      pairedEbookBookId,
      pairFileLost,
      // The same pair written anew keeps the language it had, perhaps chosen by hand.
      keptLanguage: pairFileLost && pair?.language && READ_ALONG_LANGUAGES.has(pair.language) ? { language: pair.language } : {},
      pairedAt: pairedEbookBookId !== null && pair ? pairedAtOf(pair.pairedAt) : null,
      askedAt: row.createdAt,
      stoppedOnPairChange: row.state === 'attention' && row.reason === PAIR_CHANGED,
      storedPairEbookBookId: pair?.ebookBookId ?? null,
      storedPairedAt: pair?.pairedAt ?? null,
      storedPairGone: pair !== undefined && pairedEbookBookId === null,
      job,
      readAlongMade,
      epubFileId,
      bothLandedAt: row.bothLandedAt,
      linkSkip:
        both && ebookBookId !== audiobookBookId && !linked && !ebookRequest && !audiobookRequest
          ? await this.linkSkipFor(ebookBookId, audiobookBookId, user)
          : null,
      // Without an account no right is read: the steps that need one stop at the account check.
      mayReadAlong: user === null || canGenerateReadAlong(user),
      now: this.now(),
    };
  }

  /** Why this person cannot make the link now, decided every pass so a later reason never hides it. */
  private async linkSkipFor(shelfBookId: number, newBookId: number, user: RequestUser | null): Promise<CompletionSnapshot['linkSkip']> {
    if (user === null) return null;
    if (!canEditBookLinks(user)) return LINK_SKIPPED_NO_PERMISSION;
    return (await this.links.canLinkSameWorkAs(shelfBookId, newBookId, user)) ? null : LINK_SKIPPED_NO_ACCESS;
  }

  /**
   * A pair, link or read-along this service was refused waits a few hours before it is tried again.
   * Editions import pairing would not link are looked at every pass, so linking them by hand carries on at once,
   * and so is a missing permission or an account that could not be used, so either coming back
   * carries on at once too.
   */
  private refusedRecently(row: CompletionRow, now: Date): boolean {
    if (row.state !== 'attention') return false;
    const fromImport = row.reason?.startsWith('NOT_LINKED') && !LINK_REFUSALS_OF_THIS_SERVICE.has(row.reason);
    const everyPass = fromImport || row.reason === NO_PERMISSION_READ_ALONG || row.reason === 'USER_UNAVAILABLE' || row.reason === PAIR_CHANGED;
    return !everyPass && now.getTime() - row.updatedAt.getTime() < RETRY_REFUSED_MS;
  }

  /** Writes what changed. `touch` writes anyway, so a refusal's retry clock starts again. */
  private async save(row: CompletionRow, patch: Partial<CompletionRow>, touch = false): Promise<void> {
    const changed =
      touch ||
      Object.entries(patch).some(([key, value]) => {
        const current = row[key as keyof CompletionRow];
        return current instanceof Date && value instanceof Date ? current.getTime() !== value.getTime() : current !== value;
      });
    if (!changed) return;
    await this.repository.update(row.id, patch);
    if (patch.state && patch.state !== row.state) {
      this.logger.log(
        `[book_completion.advance] [end] completionId=${row.id} from=${row.state} to=${patch.state} reason=${patch.reason ?? 'none'} durationMs=${this.advanceMs(row)} - book completion moved`,
      );
    }
  }

  /** A refusal's code, with the service's own sentence after it for the page to show. */
  private refusal(row: CompletionRow, code: string, error: unknown): string {
    if (error instanceof BadRequestException && /does not support language/.test(error.message)) return 'UNSUPPORTED_LANGUAGE';
    if (error instanceof BadRequestException && errorCodeOf(error) === READ_ALOUD_LANGUAGE_REQUIRED_ERROR) return 'LANGUAGE_REQUIRED';
    if (
      error instanceof BadRequestException ||
      error instanceof ForbiddenException ||
      error instanceof NotFoundException ||
      error instanceof ConflictException
    ) {
      return `${code}: ${error.message}`.slice(0, 500);
    }
    this.warn('refusal', row.id, error, this.advanceStarts.get(row) ?? Date.now());
    return code;
  }

  /** A book the viewer cannot open is never named, so its id and its link stay hidden. */
  private async present(rows: CompletionRow[], viewer: RequestUser): Promise<BookCompletion[]> {
    const requestIds = rows.flatMap((row) => [row.ebookRequestId, row.audiobookRequestId]).filter((id): id is number => id !== null);
    const jobIds = rows.map((row) => row.readAlongJobId).filter((id): id is string => id !== null);
    const [requests, jobs, store] = await Promise.all([
      this.repository.findRequests(requestIds),
      this.repository.findJobStatuses(jobIds),
      this.pairStore.read(),
    ]);
    const landedBookId = (requestId: number | null, bookId: number | null) => {
      const request = requestId !== null ? requests.get(requestId) : undefined;
      return bookId ?? (request?.status === 'available' ? request.matchedBookId : null);
    };
    const bookIds = rows
      .flatMap((row) => [landedBookId(row.ebookRequestId, row.ebookBookId), landedBookId(row.audiobookRequestId, row.audiobookBookId)])
      .filter((id): id is number => id !== null);
    const visible = await this.books.visibleBookTitles([...new Set(bookIds)], viewer);
    const half = (requestId: number | null, bookId: number | null) => {
      const request = requestId !== null ? requests.get(requestId) : undefined;
      const landed = landedBookId(requestId, bookId);
      return {
        requestId,
        status: (request?.status ?? null) as BookRequestStatus | null,
        bookId: landed !== null && visible.has(landed) ? landed : null,
      };
    };
    return rows.map((row) => {
      const ebook = half(row.ebookRequestId, row.ebookBookId);
      const audiobook = half(row.audiobookRequestId, row.audiobookBookId);
      const pairedEbook = audiobook.bookId !== null ? (store.pairs[String(audiobook.bookId)]?.ebookBookId ?? null) : null;
      const jobStatus = row.readAlongJobId ? (jobs.get(row.readAlongJobId) ?? null) : null;
      return {
        id: row.id,
        title: row.title,
        state: row.state,
        ebook,
        audiobook,
        paired: ebook.bookId !== null && (ebook.bookId === audiobook.bookId || pairedEbook === ebook.bookId),
        readAlong: readAlongProgress(row.state, jobStatus),
        readAlongJobId: row.readAlongJobId,
        reason: row.reason,
        updatedAt: row.updatedAt.toISOString(),
      };
    });
  }

  private warn(event: string, completionId: number | null, error: unknown, startedAt: number): void {
    this.logger.warn(
      `[book_completion.${event}] [fail] completionId=${completionId ?? 'none'} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - book completion step failed`,
    );
  }
}
