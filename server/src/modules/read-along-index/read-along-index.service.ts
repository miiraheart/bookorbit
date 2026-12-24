import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';

import { SystemCron } from '../../common/decorators/system-cron.decorator';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { JobChangesService } from '../jobs/job-changes.service';
import {
  READ_ALONG_IMPORT_REPORT_KEY,
  ReadAlongImportShortfallError,
  ReadAlongPairsStorage,
  UnreadablePairsStoreError,
} from '../read-aloud-pairs/read-along-pairs.storage';
import { ReadAlongIndexRunsRepository, type ReadAlongIndexTrigger } from './read-along-index-runs.repository';

/** A running run whose heartbeat is older than this died with its process. */
export const READ_ALONG_INDEX_STALE_MS = 10 * 60_000;
export const READ_ALONG_INDEX_JOB_TYPE = 'read-along-index' as const;

/** A run that failed: the code is what the Jobs page words, the message stays in the log. */
class ReadAlongIndexFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * The read-along index job. For now it has one step: reading the old `read_aloud_pairs_v1` settings
 * row into the pair tables, once, every row read back before it commits, the row itself left
 * untouched. Until it has completed the pairs are served from the old row, read only. A run is queued
 * at boot until then, except after an import that failed on the same old row: that one waits for a
 * person to retry it from the Jobs page.
 */
@Injectable()
export class ReadAlongIndexService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ReadAlongIndexService.name);
  private draining: Promise<void> | null = null;
  private stopped = false;

  constructor(
    private readonly runs: ReadAlongIndexRunsRepository,
    private readonly storage: ReadAlongPairsStorage,
    private readonly changes: JobChangesService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    // One server runs the index; a run still marked running at boot died with the previous process.
    await this.failInterrupted(new Date());
    if (await this.storage.isImported()) {
      void this.kick();
      return;
    }
    const [failure, digest] = await Promise.all([this.runs.latestImportFailure(), this.storage.legacyDigest()]);
    const rowDigest = (failure?.report[READ_ALONG_IMPORT_REPORT_KEY] as { rowDigest?: string | null } | undefined)?.rowDigest;
    // A write error may be the database for a moment, so boot tries again; a shortfall or an unreadable row repeats on the same row.
    if (failure && failure.errorCode !== 'import-write' && rowDigest !== undefined && rowDigest === digest) {
      this.logger.warn(
        `[read_along.index] [end] runId=${failure.id} errorCode=${failure.errorCode} - import failed on this same old row; it waits for a retry from the Jobs page, pairs served read only`,
      );
      void this.kick();
      return;
    }
    await this.request('boot', null);
  }

  onModuleDestroy(): void {
    this.stopped = true;
  }

  /** Queues a run (or keeps the one already queued) and starts the worker. */
  async request(trigger: ReadAlongIndexTrigger, userId: number | null): Promise<number> {
    const { run, created } = await this.runs.enqueue(trigger, userId);
    if (created) this.notify(true);
    void this.kick();
    return run.id;
  }

  /** Marks runs whose process died as failed, and picks up a run left queued. */
  @SystemCron('*/5 * * * *', { name: 'read-along-index-sweep' })
  async sweep(): Promise<void> {
    await this.failInterrupted(new Date(Date.now() - READ_ALONG_INDEX_STALE_MS));
  }

  private async failInterrupted(heartbeatBefore: Date): Promise<void> {
    const stale = await this.runs.failStale(heartbeatBefore);
    for (const run of stale) {
      this.logger.warn(`[read_along.index] [fail] runId=${run.id} errorClass=Interrupted error="heartbeat stopped" - index run marked failed`);
    }
    if (stale.length > 0) this.notify(true);
    void this.kick();
  }

  /** Runs queued runs one after another in this process; a second call while it drains does nothing. */
  kick(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    this.draining ??= this.drain().finally(() => (this.draining = null));
    return this.draining;
  }

  private async drain(): Promise<void> {
    for (let run = await this.runs.claim(); run && !this.stopped; run = await this.runs.claim()) {
      this.notify(true);
      await this.execute(run.id);
    }
  }

  private async execute(runId: number): Promise<void> {
    const startedAt = Date.now();
    const report: Record<string, unknown> = {};
    this.logger.log(`[read_along.index] [start] runId=${runId} - index run started`);
    try {
      if (!(await this.storage.isImported())) await this.importLegacyRow(runId, report);
      else report[READ_ALONG_IMPORT_REPORT_KEY] = { alreadyImported: true };
      if (await this.runs.finish(runId, 'completed', report, null)) {
        this.logger.log(`[read_along.index] [end] runId=${runId} durationMs=${Date.now() - startedAt} - index run completed`);
      } else {
        this.logger.warn(
          `[read_along.index] [end] runId=${runId} durationMs=${Date.now() - startedAt} - index run finished after it was marked failed; its work is kept, a retry records it`,
        );
      }
    } catch (error) {
      const code = error instanceof ReadAlongIndexFailure ? error.code : 'error';
      const message = error instanceof Error ? error.message : String(error);
      await this.runs.finish(runId, 'failed', report, code).catch(() => false);
      this.logger.error(
        `[read_along.index] [fail] runId=${runId} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.name : 'unknown'} error="${sanitizeLogValue(message.slice(0, 300))}" - index run failed`,
      );
    }
    this.notify(true);
  }

  /**
   * Writes the old row into the tables and reads every row back before committing. The old row's
   * digest goes in the report first, so a failure records which row it failed on.
   */
  private async importLegacyRow(runId: number, report: Record<string, unknown>): Promise<void> {
    const rowDigest = await this.storage.legacyDigest();
    report[READ_ALONG_IMPORT_REPORT_KEY] = { rowDigest };
    await this.runs.heartbeat(runId, { ...report });
    let result: Awaited<ReturnType<ReadAlongPairsStorage['writeImport']>>;
    try {
      result = await this.storage.writeImport(new Date());
    } catch (error) {
      if (error instanceof UnreadablePairsStoreError) throw new ReadAlongIndexFailure('import-unreadable', error.detail);
      if (error instanceof ReadAlongImportShortfallError) throw new ReadAlongIndexFailure('import-shortfall', error.detail);
      throw new ReadAlongIndexFailure('import-write', error instanceof Error ? error.message : String(error));
    }
    const { plan, written } = result;
    this.logger.log(
      `[read_along.import] [end] runId=${runId} pairs=${written.pairs} dismissals=${written.dismissals} suggestions=${written.suggestions} unreadable=${plan.unreadable.length} pairedAtReplaced=${plan.pairedAtReplaced.length} languageDropped=${plan.languageDropped.length} - old pairs row read into tables and read back, row left as it was`,
    );
    report[READ_ALONG_IMPORT_REPORT_KEY] = {
      rowDigest,
      counts: plan.counts,
      written,
      unreadable: plan.unreadable,
      pairedAtReplaced: plan.pairedAtReplaced,
      languageDropped: plan.languageDropped,
    };
  }

  private notify(state: boolean): void {
    this.changes.notify({ type: READ_ALONG_INDEX_JOB_TYPE, ownerId: null, state });
  }
}
