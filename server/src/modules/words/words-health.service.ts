import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { WordsHealthErrorCode, WordsHealthTrigger } from '@bookorbit/types';

import { SystemCron } from '../../common/decorators/system-cron.decorator';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { WordsHealthCheckRow } from '../../db/schema';
import { JobChangesService } from '../jobs/job-changes.service';
import { PushService } from '../push/push.service';
import { ReversoClient } from './reverso/reverso.client';
import { ReversoUnavailableError } from './reverso/reverso.pacer';
import { WordsHealthRepository } from './words-health.repository';

/** A word Reverso always knows, in a sentence, to tell "Reverso is down" from "this word is odd". */
export const HEALTH_WORD = { word: 'maison', sentence: 'La maison est grande.', wordPos: 3 } as const;

class NoTranslationError extends Error {
  constructor() {
    super('Reverso returned no translation for a known word');
    this.name = 'NoTranslationError';
  }
}

function errorCodeOf(error: unknown): WordsHealthErrorCode {
  if (error instanceof ReversoUnavailableError) return 'unavailable';
  if (error instanceof NoTranslationError) return 'no-translation';
  return 'error';
}

/**
 * Once a day, one known word is looked up. Each check is a row on the Jobs page; when Reverso does
 * not answer as expected, admins also get a web push, so a lookup that stops working is noticed
 * before the next lesson.
 */
@Injectable()
export class WordsHealthService implements OnApplicationBootstrap {
  private readonly logger = new Logger(WordsHealthService.name);
  /** Taken before any boot hook runs, so the boot sweep never fails a check this server started. */
  private readonly startedAt = new Date();

  constructor(
    private readonly reverso: ReversoClient,
    private readonly push: PushService,
    private readonly checks: WordsHealthRepository,
    private readonly changes: JobChangesService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      if ((await this.checks.failInterrupted(this.startedAt)) > 0) this.changed();
    } catch (error) {
      this.warn('sweep', null, error, Date.now());
    }
  }

  @SystemCron('0 15 9 * * *')
  dailyCheck(): Promise<boolean> {
    return this.run('schedule');
  }

  /** Retries a failed check from the Jobs page: it leaves Failed and a new check runs. Null when it is not a failed one. */
  async retry(id: number): Promise<WordsHealthCheckRow | null> {
    const row = await this.checks.dismissFailed(id);
    if (!row) return null;
    this.changed();
    void this.run('retry');
    return row;
  }

  /** Takes a failed check out of Failed without running another. Null when it is not a failed one. */
  async dismiss(id: number): Promise<WordsHealthCheckRow | null> {
    const row = await this.checks.dismissFailed(id);
    if (row) this.changed();
    return row;
  }

  /** False when Reverso failed, or when another check was still running so none started. */
  private async run(trigger: WordsHealthTrigger): Promise<boolean> {
    const startedAt = Date.now();
    const check = await this.checks.start(trigger);
    if (!check) return false;
    this.changed();
    try {
      const parsed = await this.reverso.translateWord(HEALTH_WORD.word, HEALTH_WORD.sentence, HEALTH_WORD.wordPos, 'fr-en');
      if (parsed.translations.length === 0) throw new NoTranslationError();
      await this.checks.complete(check.id);
      this.logger.log(
        `[words.health] [end] checkId=${check.id} trigger=${trigger} durationMs=${Date.now() - startedAt} translations=${parsed.translations.length} - Reverso answered`,
      );
      return true;
    } catch (error) {
      const code = errorCodeOf(error);
      await this.checks.fail(check.id, code);
      this.warn('check', check.id, error, startedAt);
      await this.notifyAdmins(code);
      return false;
    } finally {
      this.changed();
      await this.checks.prune(new Date()).catch((error: unknown) => this.warn('prune', check.id, error, startedAt));
    }
  }

  private async notifyAdmins(code: WordsHealthErrorCode): Promise<void> {
    const reason =
      code === 'unavailable'
        ? 'Reverso did not answer as expected'
        : code === 'no-translation'
          ? 'Reverso returned no translation for a known word'
          : 'The Reverso check could not run';
    const admins = await this.checks.activeAdminIds();
    await this.push.sendToUsers(
      admins.map((userId) => ({
        userId,
        message: {
          title: 'Words: Reverso lookups failing',
          body: `${reason}. Saved words still work; lookups are paused and retried.`,
          url: '/jobs',
          tag: 'words-reverso-health',
        },
      })),
    );
  }

  private changed(): void {
    this.changes.notify({ type: 'words-health', ownerId: null, state: true });
  }

  private warn(step: string, checkId: number | null, error: unknown, startedAt: number): void {
    this.logger.warn(
      `[words.health] [fail] checkId=${checkId ?? 'none'} step=${step} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - Reverso health check failed`,
    );
  }
}
