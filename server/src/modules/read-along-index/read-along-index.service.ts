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
import { ReadAloudPairsRepository } from '../read-aloud-pairs/read-aloud-pairs.repository';
import { ReadAlongPairCheckService } from '../read-aloud-pairs/read-along-pair-check.service';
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

/** The report keys of the pair check step and of the digest the schedule compares. */
export const READ_ALONG_PAIRS_REPORT_KEY = 'pairs';
export const READ_ALONG_FINGERPRINT_REPORT_KEY = 'fingerprint';
export const READ_ALONG_PHASE_REPORT_KEY = 'phase';

/**
 * The read-along index job. Its first step reads the old `read_aloud_pairs_v1` settings row into
 * the pair tables, once, with its count checked, the row itself left untouched; nothing reads the
 * pairs before that import has completed. Its second step checks every pair's file: a new id in
 * the same ebook record is written, a file now only in another record becomes a proposal a person
 * answers. A run is queued at boot and on the hour when the pairs' files changed since the last run.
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
    private readonly pairs: ReadAloudPairsRepository,
    private readonly pairCheck: ReadAlongPairCheckService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    // One server runs the index; a run still marked running at boot died with the previous process.
    await this.failInterrupted(new Date());
    if (!(await this.storage.isImported()) || (await this.pairsChanged())) await this.request('boot', null);
    else void this.kick();
  }

  /** Queues a run when the pairs' files or the proposals changed since the last completed run. */
  @SystemCron('17 * * * *', { name: 'read-along-index-schedule' })
  async schedule(): Promise<void> {
    if (!(await this.storage.isImported())) return;
    if (await this.pairsChanged()) await this.request('schedule', null);
  }

  private async pairsChanged(): Promise<boolean> {
    const [fingerprint, last] = await Promise.all([this.pairs.pairCheckFingerprint(), this.runs.lastCompletedReport()]);
    return last?.[READ_ALONG_FINGERPRINT_REPORT_KEY] !== fingerprint;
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
      report[READ_ALONG_PHASE_REPORT_KEY] = 'import';
      // The pairs open to every reader only once the run that imported them has completed, so the check waits for the next run.
      const importing = !(await this.storage.isImported());
      if (importing) report[READ_ALONG_IMPORT_REPORT_KEY] = await this.importLegacyRow(runId);
      else {
        report[READ_ALONG_IMPORT_REPORT_KEY] = { alreadyImported: true };
        // Read before the check: a change that lands while it runs then differs from it, so the schedule runs again.
        report[READ_ALONG_FINGERPRINT_REPORT_KEY] = await this.pairs.pairCheckFingerprint();
        await this.checkPairs(runId, report);
      }
      if (await this.runs.finish(runId, 'completed', report, null)) {
        this.logger.log(`[read_along.index] [end] runId=${runId} durationMs=${Date.now() - startedAt} importing=${importing} - index run completed`);
        if (importing) await this.request('boot', null);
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

  private async checkPairs(runId: number, report: Record<string, unknown>): Promise<void> {
    const startedAt = Date.now();
    report[READ_ALONG_PHASE_REPORT_KEY] = 'pairs';
    await this.runs.heartbeat(runId, { ...report });
    this.notify(false);
    this.logger.log(`[read_along.pair_check] [start] runId=${runId} - checking the files of the read-along pairs`);
    try {
      const counts = await this.pairCheck.run(runId, async (progress) => {
        report[READ_ALONG_PAIRS_REPORT_KEY] = { ...progress };
        await this.runs.heartbeat(runId, { ...report });
        this.notify(false);
      });
      report[READ_ALONG_PAIRS_REPORT_KEY] = counts;
      this.logger.log(
        `[read_along.pair_check] [end] runId=${runId} durationMs=${Date.now() - startedAt} checked=${counts.checked} refreshed=${counts.refreshed} proposed=${counts.proposed} proposalsKept=${counts.proposalsKept} proposalsCleared=${counts.proposalsCleared} lost=${counts.lost} changedMeanwhile=${counts.changedMeanwhile} - read-along pair files checked`,
      );
    } catch (error) {
      this.logger.error(
        `[read_along.pair_check] [fail] runId=${runId} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.name : 'unknown'} error="${sanitizeLogValue((error instanceof Error ? error.message : String(error)).slice(0, 300))}" - read-along pair check failed`,
      );
      throw new ReadAlongIndexFailure('pairs-check', error instanceof Error ? error.message : String(error));
    }
  }

  private notify(state: boolean): void {
    this.changes.notify({ type: READ_ALONG_INDEX_JOB_TYPE, ownerId: null, state });
  }
}
