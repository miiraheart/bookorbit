import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import { NotificationType, Permission, type WordsUpkeepErrorCode, type WordsUpkeepTask, type WordsUpkeepTrigger } from '@bookorbit/types';

import { SystemCron } from '../../common/decorators/system-cron.decorator';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { WordsUpkeepRunRow } from '../../db/schema';
import { JobChangesService } from '../jobs/job-changes.service';
import { NotificationService } from '../notification/notification.service';
import { ReversoClient } from './reverso/reverso.client';
import { ReversoUnavailableError } from './reverso/reverso.pacer';
import { WordsAudioService } from './words-audio.service';
import { WordsCacheRepository } from './words-cache.repository';
import { LOOKUP_CACHE_DAYS } from './words-lookup.service';
import { WordsUpkeepRepository } from './words-upkeep.repository';

/** A word Reverso always knows, in a sentence, to tell "Reverso is down" from "this word is odd". */
export const HEALTH_WORD = { word: 'maison', sentence: 'La maison est grande.', wordPos: 3 } as const;
/** Each task takes seconds: one still running after this lost its end, and is failed by the next run. */
export const WORDS_UPKEEP_STALE_MS = 15 * 60_000;

class NoTranslationError extends Error {
  constructor() {
    super('Reverso returned no translation for a known word');
    this.name = 'NoTranslationError';
  }
}

function errorCodeOf(error: unknown): WordsUpkeepErrorCode {
  if (error instanceof ReversoUnavailableError) return 'unavailable';
  if (error instanceof NoTranslationError) return 'no-translation';
  return 'error';
}

/**
 * The Words module's daily upkeep, each run a row on the Jobs page: a check that Reverso still
 * answers for a known word (those who manage the server are told when it does not, before the next
 * lesson), and clearing the lookups nobody used for a while.
 */
@Injectable()
export class WordsUpkeepService implements OnApplicationBootstrap {
  private readonly logger = new Logger(WordsUpkeepService.name);
  /** Taken before any boot hook runs, so the boot sweep never fails a run this server started. */
  private readonly startedAt = new Date();

  constructor(
    private readonly reverso: ReversoClient,
    private readonly cache: WordsCacheRepository,
    private readonly audio: WordsAudioService,
    private readonly runs: WordsUpkeepRepository,
    private readonly changes: JobChangesService,
    private readonly notifications: NotificationService,
  ) {}

  onApplicationBootstrap(): Promise<void> {
    return this.failInterrupted(this.startedAt);
  }

  @SystemCron('0 15 9 * * *')
  reversoCheck(): Promise<boolean> {
    return this.run('reverso-check', 'schedule');
  }

  @SystemCron(CronExpression.EVERY_DAY_AT_4AM)
  cacheSweep(): Promise<boolean> {
    return this.run('cache-sweep', 'schedule');
  }

  /**
   * Runs a failed task again from the Jobs page. The new run starts before the failed one leaves
   * Failed, so a retry refused because the task is already running changes nothing. Null then, or
   * when the run is not a failed one.
   */
  async retry(id: number): Promise<WordsUpkeepRunRow | null> {
    const [failed] = await this.runs.findByIds([id]);
    if (!failed || failed.status !== 'failed' || failed.dismissedAt !== null) return null;
    // A person asked: a Reverso check goes out now, whatever rest the last failure set.
    if (failed.task === 'reverso-check') this.reverso.skipRest();
    const run = await this.begin(failed.task, 'retry');
    if (!run) return null;
    const dismissed = await this.runs.dismissFailed(id);
    this.changed();
    void this.work(run);
    return dismissed;
  }

  /** Takes a failed run out of Failed without running another. Null when it is not a failed one. */
  async dismiss(id: number): Promise<WordsUpkeepRunRow | null> {
    const row = await this.runs.dismissFailed(id);
    if (row) this.changed();
    return row;
  }

  /** False when the task failed, or when a run of it was already going so none started. Never throws. */
  private async run(task: WordsUpkeepTask, trigger: WordsUpkeepTrigger): Promise<boolean> {
    const run = await this.begin(task, trigger);
    return run ? this.work(run) : false;
  }

  /** Fails runs that lost their end, then starts one; null when one of the task still runs or the row cannot be written. */
  private async begin(task: WordsUpkeepTask, trigger: WordsUpkeepTrigger): Promise<WordsUpkeepRunRow | null> {
    await this.failInterrupted(new Date(Date.now() - WORDS_UPKEEP_STALE_MS));
    try {
      const run = await this.runs.start(task, trigger);
      if (run) this.changed();
      return run;
    } catch (error) {
      this.warn(task, 'start', null, error, Date.now());
      return null;
    }
  }

  private async work(run: WordsUpkeepRunRow): Promise<boolean> {
    const startedAt = Date.now();
    try {
      const removed = run.task === 'reverso-check' ? await this.checkReverso() : await this.sweepCache();
      await this.runs.complete(run.id);
      this.logger.log(
        `[words.upkeep] [end] runId=${run.id} task=${run.task} trigger=${run.trigger} durationMs=${Date.now() - startedAt} removed=${removed ?? 'none'} - words upkeep done`,
      );
      return true;
    } catch (error) {
      const code = errorCodeOf(error);
      this.warn(run.task, 'run', run.id, error, startedAt);
      await this.runs.fail(run.id, code).catch((closing: unknown) => this.warn(run.task, 'close', run.id, closing, startedAt));
      if (run.task === 'reverso-check') await this.alert(run, code);
      return false;
    } finally {
      this.changed();
      await this.runs.prune(new Date()).catch((error: unknown) => this.warn(run.task, 'prune', run.id, error, startedAt));
    }
  }

  private async checkReverso(): Promise<null> {
    const parsed = await this.reverso.translateWord(HEALTH_WORD.word, HEALTH_WORD.sentence, HEALTH_WORD.wordPos, 'fr-en');
    if (parsed.translations.length === 0) throw new NoTranslationError();
    return null;
  }

  /** Lookups and sentence clips nobody used for as long go; what a saved word relies on stays. */
  private async sweepCache(): Promise<number> {
    const before = new Date(Date.now() - LOOKUP_CACHE_DAYS * 24 * 60 * 60 * 1000);
    return (await this.cache.sweep(before)) + (await this.audio.sweepClips(before));
  }

  /** Those who manage the server hear of it through the bell and push, by their own notification settings. */
  private async alert(run: WordsUpkeepRunRow, code: WordsUpkeepErrorCode): Promise<void> {
    try {
      await this.notifications.notify({
        type: NotificationType.WordsLookupsFailing,
        title: 'Words: Reverso lookups failing',
        message: 'Saved words still work; lookups are paused and retried.',
        actionUrl: '/jobs',
        meta: { runId: run.id, code },
        scope: { kind: 'permission', permission: Permission.ManageAppSettings },
      });
    } catch (error) {
      this.warn(run.task, 'alert', run.id, error, Date.now());
    }
  }

  private async failInterrupted(before: Date): Promise<void> {
    try {
      if ((await this.runs.failInterrupted(before)) > 0) this.changed();
    } catch (error) {
      this.warn(null, 'sweep', null, error, Date.now());
    }
  }

  private changed(): void {
    this.changes.notify({ type: 'words-upkeep', ownerId: null, state: true });
  }

  private warn(task: WordsUpkeepTask | null, step: string, runId: number | null, error: unknown, startedAt: number): void {
    this.logger.warn(
      `[words.upkeep] [fail] runId=${runId ?? 'none'} task=${task ?? 'all'} step=${step} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - words upkeep failed`,
    );
  }
}
