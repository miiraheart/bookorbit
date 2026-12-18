import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';

import { SystemCron } from '../../common/decorators/system-cron.decorator';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { JobChangesService } from '../jobs/job-changes.service';
import {
  READ_ALONG_IMPORT_REPORT_KEY,
  ReadAlongPairsStorage,
  UnreadablePairsStoreError,
  type ReadAlongImportPlan,
  type ReadAlongImportSkip,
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
 * row into the pair tables, once, with its count checked, the row itself left untouched. A run is
 * queued at boot until that import has completed; nothing reads the pairs before it has.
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
    await this.sweep();
    if (!(await this.storage.isImported())) await this.request('boot', null);
    else void this.kick();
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
    const stale = await this.runs.failStale(new Date(Date.now() - READ_ALONG_INDEX_STALE_MS));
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
      if (!(await this.storage.isImported())) report[READ_ALONG_IMPORT_REPORT_KEY] = await this.importLegacyRow(runId);
      else report[READ_ALONG_IMPORT_REPORT_KEY] = { alreadyImported: true };
      await this.runs.finish(runId, 'completed', report, null);
      this.logger.log(`[read_along.index] [end] runId=${runId} durationMs=${Date.now() - startedAt} - index run completed`);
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
   * Reads the old row, plans every row it holds, refuses when the counts do not add up, writes the
   * plan (a row already there wins), and logs every skipped entry whole so it can be put back by hand.
   */
  private async importLegacyRow(runId: number): Promise<Record<string, unknown>> {
    let plan: ReadAlongImportPlan;
    try {
      plan = await this.storage.planImport();
    } catch (error) {
      if (error instanceof UnreadablePairsStoreError) throw new ReadAlongIndexFailure('import-unreadable', error.detail);
      throw error;
    }
    if (!plan.balanced) throw new ReadAlongIndexFailure('import-unbalanced', `counts do not add up: ${JSON.stringify(plan.counts)}`);
    for (const skip of plan.skipped) this.logSkip(runId, skip);
    const written = await this.storage.writeImport(plan);
    this.logger.log(
      `[read_along.import] [end] runId=${runId} pairs=${plan.counts.pairs.imported} dismissals=${plan.counts.dismissals.imported} suggestions=${plan.counts.suggestions.imported} written=${written.pairs}/${written.dismissals}/${written.suggestions} skipped=${plan.skipped.length} unreadable=${plan.unreadable.length} - old pairs row read into tables, row left as it was`,
    );
    return { counts: plan.counts, written, skipped: plan.skipped.length, unreadable: plan.unreadable };
  }

  private logSkip(runId: number, skip: ReadAlongImportSkip): void {
    const base = `runId=${runId} kind=${skip.kind} audiobookBookId=${skip.audiobookBookId} ebookBookId=${skip.ebookBookId} reason=${skip.reason}`;
    const whole =
      skip.kind === 'pair'
        ? ` ebookFileId=${skip.entry.ebookFileId} fileHash=${skip.entry.fileHash ?? 'none'} pairedAt=${skip.entry.pairedAt} pairedBy=${skip.entry.pairedBy ?? 'none'} source=${skip.entry.source ?? 'manual'} language=${skip.entry.language ?? 'none'}`
        : '';
    this.logger.warn(`[read_along.import] [end] outcome=skipped ${base}${whole} - entry of a gone book not imported, still in the old row`);
  }

  private notify(state: boolean): void {
    this.changes.notify({ type: READ_ALONG_INDEX_JOB_TYPE, ownerId: null, state });
  }
}
