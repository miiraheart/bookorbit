import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNull } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { stat } from 'fs/promises';

import { mapWithConcurrency } from '../../common/utils/batch.utils';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import { AppSettingsService } from '../app-settings/app-settings.service';
import { METADATA_AUDIO_FORMATS } from './metadata-extraction.service';
import { MetadataService } from './metadata.service';

type Db = NodePgDatabase<typeof schema>;

const SETTING_KEY = 'audio_bitrate_backfill';
const VERSION = 1;
const EVENT = 'metadata.audio_bitrate_backfill';
const BATCH_SIZE = 200;
const CONCURRENCY = 2;
/** After boot, so the first scan and the first requests are not competing with it. */
const START_DELAY_MS = 60_000;

export interface AudioBitrateBackfillTotals {
  measured: number;
  /** Read, but the reader reported no bitrate; or not readable as audio at all. */
  unmeasured: number;
  missing: number;
  failed: number;
}

/**
 * Measures the bitrate of audio files scanned before the column existed, once. New and changed
 * files are measured by the scan itself; this only fills the ones already there.
 *
 * A file that is not on disk, or that no reader can measure, is left alone and does not hold the run
 * open: probing it again at every start would find the same. Only an error of the run itself (the
 * database, say) leaves it to the next start.
 */
@Injectable()
export class AudioBitrateBackfillService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(AudioBitrateBackfillService.name);
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<AudioBitrateBackfillTotals> | null = null;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly appSettings: AppSettingsService,
    private readonly metadata: MetadataService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setTimeout(() => {
      const startedAt = Date.now();
      void this.run().catch((error: unknown) => this.logFailure(error, startedAt));
    }, START_DELAY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearTimeout(this.timer);
  }

  run(): Promise<AudioBitrateBackfillTotals> {
    if (this.running) return this.running;
    this.running = this.backfill().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async backfill(): Promise<AudioBitrateBackfillTotals> {
    const totals: AudioBitrateBackfillTotals = { measured: 0, unmeasured: 0, missing: 0, failed: 0 };
    if ((await this.appSettings.getValue(SETTING_KEY)) === String(VERSION)) return totals;
    const startedAt = Date.now();
    this.logger.log(`[${EVENT}] [start] version=${VERSION} - measuring audio files scanned before bitrates were stored`);

    let afterId = 0;
    for (;;) {
      const files = await this.nextBatch(afterId);
      if (files.length === 0) break;
      afterId = files[files.length - 1].id;
      await mapWithConcurrency(files, CONCURRENCY, async (file) => {
        if (!(await isFile(file.absolutePath))) {
          totals.missing++;
          return;
        }
        try {
          const probe = await this.metadata.measureAudioFile(file.bookId, file.absolutePath);
          if (probe?.bitrateKbps != null) totals.measured++;
          else totals.unmeasured++;
        } catch (error) {
          totals.failed++;
          this.logFailure(error, startedAt, file.id);
        }
      });
    }

    if (totals.failed === 0) await this.appSettings.setValue(SETTING_KEY, String(VERSION));
    this.logger.log(
      `[${EVENT}] [end] version=${VERSION} durationMs=${Date.now() - startedAt} measured=${totals.measured} unmeasured=${totals.unmeasured} missing=${totals.missing} failed=${totals.failed} - audio bitrate backfill finished`,
    );
    return totals;
  }

  private nextBatch(afterId: number): Promise<Array<{ id: number; bookId: number; absolutePath: string }>> {
    const files = schema.bookFiles;
    return this.db
      .select({ id: files.id, bookId: files.bookId, absolutePath: files.absolutePath })
      .from(files)
      .where(and(gt(files.id, afterId), eq(files.role, 'content'), inArray(files.format, [...METADATA_AUDIO_FORMATS]), isNull(files.bitrateKbps)))
      .orderBy(asc(files.id))
      .limit(BATCH_SIZE);
  }

  private logFailure(error: unknown, startedAt: number, fileId?: number): void {
    this.logger.warn(
      `[${EVENT}] [fail] version=${VERSION} fileId=${fileId ?? 'none'} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.name : 'UnknownError'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - audio bitrate backfill failed`,
    );
  }
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}
