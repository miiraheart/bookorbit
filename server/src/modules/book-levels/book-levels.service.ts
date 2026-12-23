import { stat } from 'node:fs/promises';

import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { BookLevelsWordList } from '@bookorbit/types';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { bookLevelsConfig } from '../../config/config';
import type { BookLevelRun, BookLevelRunKind, BookLevelRunTrigger } from '../../db/schema';
import { JobChangesService } from '../jobs/job-changes.service';
import { BookLevelMeasuring } from './book-level-measuring';
import { BookLevelsRepository } from './book-levels.repository';
import { LEVEL_MEASURER_VERSION } from './level-measure';
import { isLexiqueHeader, readLexiconFile } from './lexicon-file';

export const BOOK_LEVELS_JOB_TYPE = 'book-levels' as const;
/** A run writes a heartbeat while it works; a running row silent this long belonged to a server that stopped. */
export const BOOK_LEVEL_RUN_STALE_MS = 10 * 60_000;
const HEARTBEAT_MS = 30_000;
const SWEEP_EVERY_MS = 60_000;
export const LEXICON_NAME = 'Lexique 3.83';
export const LEXICON_LANGUAGE = 'fr';
/**
 * A look for the file and its read that have not ended by then fail the import: a stalled drive never
 * answers, and the heartbeat would otherwise keep the run alive and hold the one running slot for good.
 */
export const LEXICON_READ_DEADLINE_MS = 5 * 60_000;

/** Stable reasons the Jobs page words; never text taken from an error. */
export type BookLevelRunErrorCode =
  'lexicon-missing' | 'lexicon-unreadable' | 'lexicon-invalid' | 'lexicon-not-imported' | 'interrupted' | 'internal';

interface ImportEnd {
  lexiconId: number;
  forms: number;
  lemmas: number;
}

class RunError extends Error {
  constructor(readonly code: BookLevelRunErrorCode) {
    super(code);
  }
}

function unreadableAfter<T>(work: Promise<T>, ms: number, onLate: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onLate();
      reject(new RunError('lexicon-unreadable'));
    }, ms);
    timer.unref?.();
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * Reading level runs, server work with no owner, of two kinds. An import, asked for by the owner, is the
 * only code that reads the word list file (LEXICON_PATH): a new file replaces the stored list, the file of
 * the stored list changes nothing, a missing or wrong file fails and leaves the stored list as it is. A
 * measure reads only the tables, so it runs with the drives asleep, and a changed file changes no level
 * until it is imported. A run is asked for (queued), claimed by one instance (running), and ends completed,
 * failed or cancelled; a measure with no list imported waits on the owner (needs-you) until one is.
 */
@Injectable()
export class BookLevelsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BookLevelsService.name);
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  private draining: Promise<void> | null = null;
  /**
   * A look for the file or its read that has not settled yet. A stat on a stalled mount cannot be stopped
   * and holds a thread of the file system pool, so a new import fails at once rather than pile up another.
   */
  private unsettledRead: Promise<void> | null = null;

  constructor(
    private readonly repo: BookLevelsRepository,
    private readonly changes: JobChangesService,
    private readonly measuring: BookLevelMeasuring,
    @Inject(bookLevelsConfig.KEY) private readonly config: Pick<ConfigType<typeof bookLevelsConfig>, 'lexiconPath'>,
  ) {}

  onModuleInit(): void {
    this.sweepTimer = setInterval(() => void this.tick(), SWEEP_EVERY_MS);
    this.sweepTimer.unref?.();
    void this.tick();
  }

  onModuleDestroy(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
  }

  /** Asks for a run and starts it when nothing else runs. The answer is the run as it stands when asked. */
  async request(
    kind: BookLevelRunKind,
    trigger: BookLevelRunTrigger,
    requestedByUserId: number | null,
    retryOfRunId: number | null = null,
  ): Promise<BookLevelRun> {
    const run = await this.repo.queue(kind, trigger, requestedByUserId, retryOfRunId);
    this.notify(true);
    void this.drain().catch((error: unknown) =>
      this.logger.warn(`[book_levels.drain] [fail] runId=${run.id} durationMs=0 ${this.errorFields(error)} - reading level runs did not start`),
    );
    return run;
  }

  /** A waiting run ends now; a running measure stops before its next book. An import is one transaction. */
  async cancel(id: number): Promise<BookLevelRun | null> {
    const run = (await this.repo.cancel(id)) ?? (await this.repo.requestCancel(id));
    if (run) this.notify(true);
    return run;
  }

  async dismiss(id: number): Promise<BookLevelRun | null> {
    const run = await this.repo.dismiss(id);
    if (run) this.notify(true);
    return run;
  }

  /**
   * The word list measures read, the last import and the last measure, and how many books the next measure
   * would read, for the levels settings. The file itself is never looked at here: only its configured place.
   */
  async wordList(): Promise<BookLevelsWordList> {
    const [lexicon, lastImport, lastMeasure] = await Promise.all([
      this.repo.currentLexicon(LEXICON_LANGUAGE),
      this.repo.latestRun('import'),
      this.repo.latestRun('measure'),
    ]);
    const measuring = lastMeasure?.status === 'running';
    const staleBooks = lexicon && !measuring ? await this.repo.countStale(LEVEL_MEASURER_VERSION, lexicon.id) : null;
    return {
      path: this.config.lexiconPath,
      staleBooks,
      lexicon: lexicon && {
        name: lexicon.name,
        formCount: lexicon.formCount,
        lemmaCount: lexicon.lemmaCount,
        importedAt: lexicon.importedAt.toISOString(),
      },
      lastImport: lastImport && {
        id: lastImport.id,
        status: lastImport.status,
        errorCode: lastImport.errorCode,
        formsImported: lastImport.formsImported,
        lemmasImported: lastImport.lemmasImported,
        finishedAt: lastImport.finishedAt?.toISOString() ?? null,
      },
      lastMeasure: lastMeasure && {
        id: lastMeasure.id,
        status: lastMeasure.status,
        errorCode: lastMeasure.errorCode,
        totalBooks: lastMeasure.totalBooks,
        measuredBooks: lastMeasure.measuredBooks,
        failedBooks: lastMeasure.failedBooks,
        finishedAt: lastMeasure.finishedAt?.toISOString() ?? null,
      },
    };
  }

  /** Fails runs a stopped server left running, then starts what waits. */
  async tick(): Promise<void> {
    try {
      const swept = await this.repo.sweep(new Date(Date.now() - BOOK_LEVEL_RUN_STALE_MS));
      if (swept.length > 0) this.notify(true);
      await this.drain();
    } catch (error) {
      this.logger.warn(`[book_levels.tick] [fail] durationMs=0 ${this.errorFields(error)} - reading level sweep failed`);
    }
  }

  /** Runs waiting runs one after another; a second call while one drains waits for the same pass. */
  drain(): Promise<void> {
    this.draining ??= (async () => {
      try {
        for (let run = await this.repo.claim(); run; run = await this.repo.claim()) {
          this.notify(true);
          await this.process(run);
        }
      } finally {
        this.draining = null;
      }
    })();
    return this.draining;
  }

  private async process(run: BookLevelRun): Promise<void> {
    const startedAt = Date.now();
    this.logger.log(`[book_levels.run] [start] runId=${run.id} kind=${run.kind} trigger=${run.trigger} - reading level run started`);
    const beat = setInterval(() => void this.repo.heartbeat(run.id).catch(() => undefined), HEARTBEAT_MS);
    beat.unref?.();
    try {
      if (run.kind === 'import') await this.importRun(run, startedAt);
      else await this.measureRun(run, startedAt);
    } catch (error) {
      const code = error instanceof RunError ? error.code : 'internal';
      if (code === 'lexicon-not-imported') await this.repo.needsYou(run.id, run.kind, code);
      else await this.repo.finish(run.id, 'failed', { errorCode: code });
      this.logger.warn(
        `[book_levels.run] [fail] runId=${run.id} kind=${run.kind} durationMs=${Date.now() - startedAt} code=${code} ${this.errorFields(error)} - reading level run stopped`,
      );
    } finally {
      clearInterval(beat);
      this.notify(true);
    }
  }

  private async importRun(run: BookLevelRun, startedAt: number): Promise<void> {
    const end = await this.importFile(this.config.lexiconPath);
    const { requeued } = await this.repo.finishImport(run.id, { lexiconId: end.lexiconId, formsImported: end.forms, lemmasImported: end.lemmas });
    this.logger.log(
      `[book_levels.run] [end] runId=${run.id} kind=import durationMs=${Date.now() - startedAt} lexiconId=${end.lexiconId} forms=${end.forms} lemmas=${end.lemmas} - word list import ended`,
    );
    if (requeued) this.notify(true);
  }

  /** Measures with the last imported word list, read from the tables; the file is never looked at. */
  private async measureRun(run: BookLevelRun, startedAt: number): Promise<void> {
    const lexicon = await this.repo.currentLexicon(LEXICON_LANGUAGE);
    if (!lexicon) throw new RunError('lexicon-not-imported');
    const counts = await this.measuring.run(run.id, lexicon.id, () => this.notify(false));
    await this.repo.finish(run.id, counts.cancelled ? 'cancelled' : 'completed', { lexiconId: lexicon.id });
    this.logger.log(
      `[book_levels.run] [end] runId=${run.id} kind=measure durationMs=${Date.now() - startedAt} lexiconId=${lexicon.id} processed=${counts.processed} measured=${counts.measured} skipped=${counts.skipped} failed=${counts.failed} cancelled=${counts.cancelled} - reading level run ended`,
    );
  }

  /** Stores the file's word list in place of the current one; the current list's own file stores nothing. */
  private async importFile(path: string): Promise<ImportEnd> {
    if (this.unsettledRead) throw new RunError('lexicon-unreadable');
    const abort = new AbortController();
    const reading = this.readFile(path, abort.signal);
    const settled = reading.then(
      () => undefined,
      () => undefined,
    );
    this.unsettledRead = settled;
    void settled.then(() => {
      if (this.unsettledRead === settled) this.unsettledRead = null;
    });
    const read = await unreadableAfter(reading, LEXICON_READ_DEADLINE_MS, () => abort.abort());
    if (!isLexiqueHeader(read.header) || read.lexicon.lemmas.size === 0) throw new RunError('lexicon-invalid');
    const saved = await this.repo.saveLexicon({ language: LEXICON_LANGUAGE, name: LEXICON_NAME, sha256: read.sha256 }, read.lexicon);
    const { lexicon, imported } = saved;
    return { lexiconId: lexicon.id, forms: imported ? lexicon.formCount : 0, lemmas: imported ? lexicon.lemmaCount : 0 };
  }

  /** Looks for the file and reads it: both wait on the drive, so both sit under the one deadline. */
  private async readFile(path: string, signal: AbortSignal): Promise<Awaited<ReturnType<typeof readLexiconFile>>> {
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) throw new RunError('lexicon-missing');
    return await readLexiconFile(path, signal).catch(() => {
      throw new RunError('lexicon-unreadable');
    });
  }

  private notify(state: boolean): void {
    this.changes.notify({ type: BOOK_LEVELS_JOB_TYPE, ownerId: null, state });
  }

  private errorFields(error: unknown): string {
    const name = error instanceof RunError ? 'RunError' : error instanceof Error ? error.name : 'Error';
    return `errorClass=${name} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}"`;
  }
}
