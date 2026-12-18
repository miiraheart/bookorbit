import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { stat } from 'fs/promises';

import { mapWithConcurrency } from '../../common/utils/batch.utils';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { AppSettingsService } from '../app-settings/app-settings.service';
import { MaintenanceTaskRegistry, type MaintenanceContext, type MaintenanceOutcome } from '../maintenance-runs/maintenance-task.registry';
import { AudioBitrateBackfillRepository } from './audio-bitrate-backfill.repository';
import { MetadataService } from './metadata.service';

/** Where servers before the Jobs runner recorded the backfill as done; still written, so going back to one does not redo it. */
const SETTING_KEY = 'audio_bitrate_backfill';
const VERSION = 1;
export const AUDIO_BITRATE_TASK_KEY = 'audio-bitrate';
const EVENT = 'metadata.audio_bitrate_backfill';
const BATCH_SIZE = 200;
const CONCURRENCY = 2;
/** After boot, so the first scan and the first requests are not competing with it. */
const START_DELAY_MS = 60_000;

/**
 * Measures the bitrate of audio files scanned before the column existed, once, as a maintenance job.
 * New and changed files are measured by the scan itself; this only fills the ones already there.
 *
 * A file that is not on disk, or that no reader can measure, is counted and left alone: probing it
 * again would find the same. A file whose probe throws counts as failed, and the run ends failed so a
 * retry can try those again from where it stopped.
 */
@Injectable()
export class AudioBitrateBackfillService implements OnModuleInit {
  private readonly logger = new Logger(AudioBitrateBackfillService.name);

  constructor(
    private readonly repository: AudioBitrateBackfillRepository,
    private readonly appSettings: AppSettingsService,
    private readonly metadata: MetadataService,
    private readonly tasks: MaintenanceTaskRegistry,
  ) {}

  onModuleInit(): void {
    this.tasks.register({
      key: AUDIO_BITRATE_TASK_KEY,
      signature: `v${VERSION}`,
      startDelayMs: START_DELAY_MS,
      legacyDone: async () => (await this.appSettings.getValue(SETTING_KEY)) === String(VERSION),
      onCompleted: () => this.appSettings.setValue(SETTING_KEY, String(VERSION)),
      run: (context) => this.backfill(context),
    });
  }

  async backfill({ checkpoint, signal, report }: MaintenanceContext): Promise<MaintenanceOutcome> {
    let afterId = typeof checkpoint?.afterId === 'number' ? checkpoint.afterId : 0;
    const total = await this.repository.countFilesWithoutBitrate(afterId);
    const counts = { measured: 0, unmeasured: 0, missing: 0, failed: 0 };
    // The next attempt starts again at the first file that failed or was left when cancelled; the ones before it are settled.
    let firstOpenId: number | null = null;
    const leaveOpen = (id: number) => {
      firstOpenId = firstOpenId === null ? id : Math.min(firstOpenId, id);
    };
    const outcome = (): MaintenanceOutcome => ({
      done: counts.measured + counts.unmeasured + counts.missing + counts.failed,
      total,
      failed: counts.failed,
      extra: { measured: counts.measured, unmeasured: counts.unmeasured, missing: counts.missing },
      checkpoint: { afterId: firstOpenId === null ? afterId : firstOpenId - 1 },
    });
    await report(outcome());

    while (!signal.aborted) {
      const files = await this.repository.findFilesWithoutBitrate(afterId, BATCH_SIZE);
      if (files.length === 0) break;
      await mapWithConcurrency(files, CONCURRENCY, async (file) => {
        if (signal.aborted) {
          leaveOpen(file.id);
          return;
        }
        if (!(await isFile(file.absolutePath))) {
          counts.missing++;
          return;
        }
        try {
          const bitrateKbps = await this.metadata.probeAudioBitrate(file.absolutePath);
          if (bitrateKbps === null) {
            counts.unmeasured++;
            return;
          }
          await this.repository.writeBitrate(file.id, bitrateKbps);
          counts.measured++;
        } catch (error) {
          counts.failed++;
          leaveOpen(file.id);
          this.logger.warn(
            `[${EVENT}] [fail] fileId=${file.id} errorClass=${error instanceof Error ? error.name : 'UnknownError'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - audio bitrate not measured`,
          );
        }
      });
      afterId = files[files.length - 1].id;
      await report(outcome());
    }
    return outcome();
  }
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}
