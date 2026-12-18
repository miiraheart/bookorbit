import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';

import { SystemCron } from '../../common/decorators/system-cron.decorator';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { JobChangesService } from '../jobs/job-changes.service';
import {
  READ_ALONG_IMPORT_REPORT_KEY,
  ReadAlongPairsStorage,
  UnreadablePairsStoreError,
  type ReadAlongImportPlan,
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
    // One server runs the index; a run still marked running at boot died with the previous process.
    await this.failInterrupted(new Date());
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
      if (!(await this.storage.isImported())) report[READ_ALONG_IMPORT_REPORT_KEY] = await this.importLegacyRow(runId);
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
   * Plans every entry of the old row, refuses when the counts do not add up, and writes the plan;
   * a row already in a table wins, so a second import changes nothing.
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
    await this.runs.heartbeat(runId, { [READ_ALONG_IMPORT_REPORT_KEY]: { counts: plan.counts } });
    const written = await this.storage.writeImport(plan);
    this.logger.log(
      `[read_along.import] [end] runId=${runId} pairs=${plan.counts.pairs.imported} dismissals=${plan.counts.dismissals.imported} suggestions=${plan.counts.suggestions.imported} written=${written.pairs}/${written.dismissals}/${written.suggestions} unreadable=${plan.unreadable.length} - old pairs row read into tables, row left as it was`,
    );
    if (written.pairs !== plan.pairs.length || written.dismissals !== plan.dismissals.length || written.suggestions !== plan.suggestions.length) {
      this.logger.warn(
        `[read_along.import] [end] runId=${runId} planned=${plan.pairs.length}/${plan.dismissals.length}/${plan.suggestions.length} written=${written.pairs}/${written.dismissals}/${written.suggestions} - some rows were already in the tables and were kept as they were`,
      );
    }
    return { counts: plan.counts, written, unreadable: plan.unreadable };
  }

  private notify(state: boolean): void {
    this.changes.notify({ type: READ_ALONG_INDEX_JOB_TYPE, ownerId: null, state });
  }
}
