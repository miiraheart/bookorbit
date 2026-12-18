import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';

import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { BookLevelsWordList } from '@bookorbit/types';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { bookLevelsConfig } from '../../config/config';
import type { BookLevelRun, BookLevelRunTrigger } from '../../db/schema';
import { JobChangesService } from '../jobs/job-changes.service';
import { BookLevelMeasuring } from './book-level-measuring';
import { BookLevelsRepository } from './book-levels.repository';
import { readLexiconFile } from './lexicon-file';

export const BOOK_LEVELS_JOB_TYPE = 'book-levels' as const;
/** A run writes a heartbeat while it works; a running row silent this long belonged to a server that stopped. */
export const BOOK_LEVEL_RUN_STALE_MS = 10 * 60_000;
const HEARTBEAT_MS = 30_000;
const SWEEP_EVERY_MS = 60_000;
export const LEXICON_NAME = 'Lexique 3.83';

/** Stable reasons the Jobs page words; never text taken from an error. */
export type BookLevelRunErrorCode = 'lexicon-missing' | 'lexicon-unreadable' | 'lexicon-invalid' | 'interrupted' | 'internal';

class RunError extends Error {
  constructor(readonly code: BookLevelRunErrorCode) {
    super(code);
  }
}

async function fileSha256(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/**
 * Reading level runs, server work with no owner. A run is asked for (queued), claimed by one instance
 * (running), and ends completed or failed; with no word list to read and none imported, it waits on the
 * owner (needs-you) until asked again. This slice has one phase, the word list: a file not seen before is
 * imported once, a file already imported is left as it is.
 */
@Injectable()
export class BookLevelsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BookLevelsService.name);
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  private draining: Promise<void> | null = null;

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
  async request(trigger: BookLevelRunTrigger, requestedByUserId: number | null, retryOfRunId: number | null = null): Promise<BookLevelRun> {
    const run = await this.repo.queue(trigger, requestedByUserId, retryOfRunId);
    this.notify(true);
    void this.drain().catch((error: unknown) =>
      this.logger.warn(`[book_levels.drain] [fail] runId=${run.id} durationMs=0 ${this.errorFields(error)} - reading level runs did not start`),
    );
    return run;
  }

  /** A waiting run ends now; a running one stops before its next book. */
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

  /** The word list in use and the last run, for the levels settings. */
  async wordList(): Promise<BookLevelsWordList> {
    const [lexicon, run] = await Promise.all([this.repo.latestLexicon(), this.repo.latestRun()]);
    return {
      lexicon: lexicon && {
        name: lexicon.name,
        formCount: lexicon.formCount,
        lemmaCount: lexicon.lemmaCount,
        importedAt: lexicon.importedAt.toISOString(),
      },
      lastRun: run && {
        id: run.id,
        status: run.status,
        errorCode: run.errorCode,
        imported: run.lexiconImported,
        totalBooks: run.totalBooks,
        measuredBooks: run.measuredBooks,
        failedBooks: run.failedBooks,
        finishedAt: run.finishedAt?.toISOString() ?? null,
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
    const path = this.config.lexiconPath;
    this.logger.log(`[book_levels.run] [start] runId=${run.id} trigger=${run.trigger} phase=lexicon - reading level run started`);
    const beat = setInterval(() => void this.repo.heartbeat(run.id).catch(() => undefined), HEARTBEAT_MS);
    beat.unref?.();
    try {
      const { lexiconId, imported } = await this.lexiconPhase(path);
      const counts = await this.measuring.run(run.id, lexiconId, () => this.notify(false));
      await this.repo.finish(run.id, counts.cancelled ? 'cancelled' : 'completed', { lexiconId, lexiconImported: imported });
      this.logger.log(
        `[book_levels.run] [end] runId=${run.id} durationMs=${Date.now() - startedAt} lexiconId=${lexiconId} imported=${imported} processed=${counts.processed} measured=${counts.measured} skipped=${counts.skipped} failed=${counts.failed} cancelled=${counts.cancelled} - reading level run ended`,
      );
    } catch (error) {
      const code = error instanceof RunError ? error.code : 'internal';
      if (code === 'lexicon-missing') await this.repo.needsYou(run.id, code);
      else await this.repo.finish(run.id, 'failed', { errorCode: code });
      this.logger.warn(
        `[book_levels.run] [fail] runId=${run.id} durationMs=${Date.now() - startedAt} code=${code} ${this.errorFields(error)} - reading level run stopped`,
      );
    } finally {
      clearInterval(beat);
      this.notify(true);
    }
  }

  /** The word list the run measures with: the file's, imported once; the last imported one when the file is away. */
  private async lexiconPhase(path: string): Promise<{ lexiconId: number; imported: boolean }> {
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) {
      const latest = await this.repo.latestLexicon();
      if (!latest) throw new RunError('lexicon-missing');
      return { lexiconId: latest.id, imported: false };
    }
    const sha256 = await fileSha256(path).catch(() => {
      throw new RunError('lexicon-unreadable');
    });
    const known = await this.repo.lexiconBySha(sha256);
    if (known) return { lexiconId: known.id, imported: false };
    const read = await readLexiconFile(path).catch(() => {
      throw new RunError('lexicon-unreadable');
    });
    if (read.lexicon.lemmas.size === 0) throw new RunError('lexicon-invalid');
    // The bytes read are the ones hashed; a file swapped between the two reads is imported under what was read.
    const saved = await this.repo.saveLexicon({ language: 'fr', name: LEXICON_NAME, sha256: read.sha256 }, read.lexicon);
    return { lexiconId: saved.lexicon.id, imported: saved.imported };
  }

  private notify(state: boolean): void {
    this.changes.notify({ type: BOOK_LEVELS_JOB_TYPE, ownerId: null, state });
  }

  private errorFields(error: unknown): string {
    const name = error instanceof RunError ? 'RunError' : error instanceof Error ? error.name : 'Error';
    return `errorClass=${name} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}"`;
  }
}
