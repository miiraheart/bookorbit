import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import type { ReadAlongBookStatesResponse } from '@bookorbit/types';

import { BookChangesService } from '../../common/book-changes/book-changes.service';
import { SystemCron } from '../../common/decorators/system-cron.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { LibraryService } from '../library/library.service';
import { ReadAlongMatchIndex } from './read-aloud-match-index';
import { ReadAloudMatchIndexRepository } from './read-aloud-match-index.repository';
import { evaluateReadAlong } from './read-aloud-pair-evaluate';
import { ReadAloudPairsRepository } from './read-aloud-pairs.repository';
import { buildReadAlongBookStates, readAlongStatesForUser } from './read-along-book-states.builder';
import { ReadAlongBookStatesRepository } from './read-along-book-states.repository';
import type { ReadAlongBookStatesSnapshot } from './read-along-book-states.store';

export const READ_ALONG_BOOK_STATES_BOOT_DELAY_MS = 30_000;

/**
 * Keeps the read-along state of every book in `app_settings`, where library filters read it in SQL.
 * Refreshed after boot, every five minutes, after every pair write and when a changed book gained or
 * lost a read-along (one published or deleted); a refresh asked for while one runs makes that one
 * run once more, and a failed one keeps the last snapshot.
 */
@Injectable()
export class ReadAlongBookStatesService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ReadAlongBookStatesService.name);
  private running: Promise<void> | null = null;
  private wanted = false;
  private readonly changedBooks = new Set<number>();
  /** The records the last snapshot shows as built, to tell whether a changed book's state moved. */
  private built: ReadonlySet<number> | null = null;
  private bootTimer: ReturnType<typeof setTimeout> | null = null;
  private stopListening: (() => void) | null = null;
  private stopBookChanges: (() => void) | null = null;

  constructor(
    private readonly pairs: ReadAloudPairsRepository,
    private readonly index: ReadAlongMatchIndex,
    private readonly files: ReadAloudMatchIndexRepository,
    private readonly store: ReadAlongBookStatesRepository,
    private readonly libraries: LibraryService,
    private readonly bookChanges: BookChangesService,
  ) {}

  onApplicationBootstrap(): void {
    this.stopListening = this.index.onInvalidate(() => void this.refresh());
    this.stopBookChanges = this.bookChanges.listen((change) => {
      if ('bookIds' in change) this.checkBooks(change.bookIds);
    });
    this.bootTimer = setTimeout(() => void this.refresh(), READ_ALONG_BOOK_STATES_BOOT_DELAY_MS);
    this.bootTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.bootTimer) clearTimeout(this.bootTimer);
    this.stopListening?.();
    this.stopBookChanges?.();
  }

  @SystemCron(CronExpression.EVERY_5_MINUTES)
  scheduledRefresh(): Promise<void> {
    return this.refresh();
  }

  refresh(): Promise<void> {
    this.wanted = true;
    return this.run();
  }

  /** Waits for a refresh or a check in flight, so a read right after a pair write or a file change sees it. */
  async forUser(user: RequestUser): Promise<ReadAlongBookStatesResponse> {
    if (this.running) await this.running;
    const [libraryIds, editableIds] = await Promise.all([this.libraries.findAccessibleLibraryIds(user), this.libraries.findEditableLibraryIds(user)]);
    const [snapshot, visible] = await Promise.all([this.store.read(), this.files.visibleBookIds(user, libraryIds)]);
    const editable = await this.editableAudiobooks(snapshot, visible, new Set(editableIds));
    return readAlongStatesForUser(snapshot, visible, (audiobookId) => editable.has(audiobookId));
  }

  /** The suggested audiobooks this user may pair, read from their libraries alone: pairing needs edit access. */
  private async editableAudiobooks(
    snapshot: ReadAlongBookStatesSnapshot | null,
    visible: ReadonlySet<number>,
    editableIds: ReadonlySet<number>,
  ): Promise<Set<number>> {
    const suggested = [
      ...new Set((snapshot?.suggestions ?? []).filter(([audio, ebook]) => visible.has(audio) && visible.has(ebook)).map(([audio]) => audio)),
    ];
    if (suggested.length === 0) return new Set();
    const libraries = await this.files.libraryIdsOf(suggested);
    return new Set(suggested.filter((id) => editableIds.has(libraries.get(id) ?? -1)));
  }

  /** Started while the change is announced, so a read that follows waits for it. */
  private checkBooks(bookIds: readonly number[]): void {
    for (const id of bookIds) this.changedBooks.add(id);
    void this.run();
  }

  private run(): Promise<void> {
    this.running ??= this.drain().finally(() => {
      this.running = null;
      if (this.wanted || this.changedBooks.size > 0) void this.run();
    });
    return this.running;
  }

  /** One check of the books changed so far, then refreshes for as long as one is asked for. */
  private async drain(): Promise<void> {
    if (!this.wanted && this.changedBooks.size > 0) {
      const bookIds = [...this.changedBooks];
      this.changedBooks.clear();
      if (await this.builtChanged(bookIds)) this.wanted = true;
    }
    while (this.wanted) {
      this.wanted = false;
      // The refresh reads every book as it is now, so the changes so far need no check of their own.
      this.changedBooks.clear();
      await this.refreshOnce();
    }
  }

  /** Whether any of these books gained or lost a read-along since the last snapshot. Never throws. */
  private async builtChanged(bookIds: readonly number[]): Promise<boolean> {
    const startedAt = Date.now();
    try {
      const built = this.built ?? new Set((await this.store.read())?.built ?? []);
      this.built ??= built;
      const narrated = new Set(await this.files.findNarratedBookIds(bookIds));
      return bookIds.some((id) => narrated.has(id) !== built.has(id));
    } catch (err) {
      this.logger.warn(
        `[read_aloud.book_states_check] [fail] books=${bookIds.length} durationMs=${Date.now() - startedAt} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - read-along states not checked for changed books`,
      );
      return false;
    }
  }

  /** Before each refresh, so a pair never outlives its audiobook's record. */
  /** Never stops the refresh: a failed prune is logged and the states are built from the store as it is. */
  private async pruneGoneAudiobooks(): Promise<void> {
    const startedAt = Date.now();
    let result: Awaited<ReturnType<ReadAloudPairsRepository['pruneGoneAudiobooks']>>;
    try {
      result = await this.pairs.pruneGoneAudiobooks();
    } catch (err) {
      this.logger.warn(
        `[read_aloud.pairs_prune] [fail] durationMs=${Date.now() - startedAt} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - pairs not pruned, states refreshed anyway`,
      );
      return;
    }
    const { removed, moved } = result;
    if (removed.length === 0 && moved.length === 0) return;
    this.index.invalidate();
    this.logger.log(
      `[read_aloud.pairs_prune] [end] removed=${removed.length} moved=${moved.length} removedPairs=${removed.map((pair) => `${pair.audiobookBookId}:${pair.ebookBookId}:${pair.ebookFileId}`).join(',')} movedIds=${moved.map(([from, to]) => `${from}>${to}`).join(',')} - pairs of deleted or merged audiobooks cleaned up`,
    );
  }

  private async refreshOnce(): Promise<void> {
    const event = 'read_aloud.book_states';
    const startedAt = Date.now();
    try {
      await this.pruneGoneAudiobooks();
      const view = await this.index.forAll();
      const [resolved, evaluated, narrated] = await Promise.all([
        this.pairs.resolvePairs(),
        evaluateReadAlong(this.pairs, this.files, view, view.audio),
        this.files.findNarratedBookIds(),
      ]);
      const snapshot = buildReadAlongBookStates(resolved, evaluated, narrated);
      await this.store.write(snapshot);
      this.built = new Set(snapshot.built);
      this.logger.debug(
        `[${event}] [end] durationMs=${Date.now() - startedAt} pairs=${snapshot.pairs.length} suggestions=${snapshot.suggestions.length} built=${snapshot.built.length} - read-along book states refreshed`,
      );
    } catch (err) {
      const errorClass = err instanceof Error ? err.name : 'Error';
      const errorMessage = sanitizeLogValue(err instanceof Error ? err.message : String(err));
      this.logger.warn(
        `[${event}] [fail] durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="${errorMessage}" - kept the last read-along book states`,
      );
    }
  }
}
