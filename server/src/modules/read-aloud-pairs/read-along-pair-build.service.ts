import { BadRequestException, ConflictException, Injectable, Logger, ServiceUnavailableException, type OnApplicationBootstrap } from '@nestjs/common';
import { READ_ALOUD_LANGUAGE_REQUIRED_ERROR, type ReadAloudJob } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { JobChangesService } from '../jobs/job-changes.service';
import { ReadAloudService } from '../read-aloud/read-aloud.service';
import { UserPreferencesService } from '../user-preferences/user-preferences.service';
import { ReadAloudMatchIndexRepository } from './read-aloud-match-index.repository';
import { ReadAlongAutoBuildsRepository, type AutoBuildRow } from './read-along-auto-builds.repository';

function errorCodeOf(error: BadRequestException): unknown {
  const body = error.getResponse();
  return typeof body === 'object' && body !== null ? (body as { errorCode?: unknown }).errorCode : undefined;
}

/** Why the automatic build of a new pair queued nothing, as a stable code the Jobs page words. */
export function autoBuildRefusalCode(error: unknown): string {
  if (error instanceof ConflictException) return 'job-active';
  if (error instanceof ServiceUnavailableException) return 'worker-unavailable';
  if (error instanceof BadRequestException) {
    if (errorCodeOf(error) === READ_ALOUD_LANGUAGE_REQUIRED_ERROR) return 'language-required';
    if (/does not support language/.test(error.message)) return 'unsupported-language';
    return 'refused';
  }
  return 'error';
}

/** A try only queues a read-along, a matter of seconds: one still running after this lost its end. */
export const AUTO_BUILD_STALE_MS = 15 * 60_000;

export interface PairBuildSource {
  audiobookBookId: number;
  ebookBookId: number;
  ebookFileId: number;
}

/**
 * Queues the read-along of a paired audiobook through the read-aloud service, with the pairing
 * user's own highlighting default. The language is left to the service: the book's own, else the
 * pair's.
 */
@Injectable()
export class ReadAlongPairBuildService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ReadAlongPairBuildService.name);
  /** Taken before any boot hook runs, so the boot sweep never fails a try this server made. */
  private readonly startedAt = new Date();

  constructor(
    private readonly readAloud: ReadAloudService,
    private readonly preferences: UserPreferencesService,
    private readonly files: ReadAloudMatchIndexRepository,
    private readonly attempts: ReadAlongAutoBuildsRepository,
    private readonly jobChanges: JobChangesService,
  ) {}

  /** A try still running when the server starts died with the last process: it is failed, never left running. */
  onApplicationBootstrap(): Promise<void> {
    return this.failInterrupted(this.startedAt);
  }

  /** Fails the tries left running from before `before`: at boot the last server's, before each try the ones that lost their end. */
  private async failInterrupted(before: Date): Promise<void> {
    try {
      const owners = await this.attempts.failInterrupted(before);
      for (const ownerId of new Set(owners)) this.changed(ownerId);
    } catch (error) {
      this.logger.warn(
        `[read_along.auto_build] [fail] step=sweep errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - interrupted tries not marked failed`,
      );
    }
  }

  /** Dismisses a failed try from the Jobs area's Failed list. Null when it is not a failed one. */
  async dismiss(attemptId: number): Promise<AutoBuildRow | null> {
    const row = await this.attempts.dismiss(attemptId);
    if (row) this.changed(row.userId);
    return row;
  }

  /** Whether the audiobook already has a read-along made from this EPUB. */
  async hasReadAlongFrom(audiobookBookId: number, ebookFileId: number): Promise<boolean> {
    const outputs = await this.files.findReadAlongOutputs([audiobookBookId]);
    return outputs.some((output) => output.epubFileId === ebookFileId);
  }

  async build(source: PairBuildSource, user: RequestUser): Promise<ReadAloudJob> {
    const { defaultGranularity } = await this.preferences.getReadAloudPreferences(user.id);
    return this.readAloud.create(
      source.audiobookBookId,
      { epubFileId: source.ebookFileId, epubBookId: source.ebookBookId, ...(defaultGranularity ? { granularity: defaultGranularity } : {}) },
      user,
    );
  }

  /**
   * The "build automatically" setting, run once a new pair is saved. Never fails the pairing: a
   * read-along that cannot be queued now (one already running, the worker down, an unsupported
   * language) is logged and left to the person.
   */
  async buildIfAutomatic(source: PairBuildSource, user: RequestUser): Promise<void> {
    const event = 'read_along.auto_build';
    const startedAt = Date.now();
    let attempt: AutoBuildRow | null = null;
    try {
      const { autoBuildPairs } = await this.preferences.getReadAloudPreferences(user.id);
      if (autoBuildPairs !== true) return;
      await this.failInterrupted(new Date(Date.now() - AUTO_BUILD_STALE_MS));
      attempt = await this.startAttempt(user.id, source);
      const job = await this.build(source, user);
      if (attempt) await this.completeAttempt(attempt, job.id);
      this.logger.log(
        `[${event}] [end] jobId=${job.id} bookId=${source.audiobookBookId} ebookBookId=${source.ebookBookId} userId=${user.id} durationMs=${Date.now() - startedAt} - read-along queued for a new pair`,
      );
    } catch (error) {
      if (error instanceof BadRequestException && errorCodeOf(error) === READ_ALOUD_LANGUAGE_REQUIRED_ERROR) {
        await this.readAloud.reportRefusedBuild(source.audiobookBookId, READ_ALOUD_LANGUAGE_REQUIRED_ERROR, user);
      }
      const expected = error instanceof ConflictException || error instanceof BadRequestException || error instanceof ServiceUnavailableException;
      const message = sanitizeLogValue(error instanceof Error ? error.message : String(error));
      const line = `[${event}] [fail] bookId=${source.audiobookBookId} userId=${user.id} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.name : 'Error'} error="${message}" - read-along not queued for the new pair`;
      if (expected) this.logger.log(line);
      else this.logger.warn(line);
      if (attempt) await this.failAttempt(attempt, autoBuildRefusalCode(error));
    }
  }

  /** The build still goes ahead when its row cannot be written; it is only not shown. */
  private async startAttempt(userId: number, source: PairBuildSource): Promise<AutoBuildRow | null> {
    try {
      const attempt = await this.attempts.start(userId, source.audiobookBookId, source.ebookBookId);
      this.changed(userId);
      return attempt;
    } catch (error) {
      this.logger.warn(
        `[read_along.auto_build] [fail] bookId=${source.audiobookBookId} userId=${userId} step=record errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - try not recorded`,
      );
      return null;
    }
  }

  /** The read-along is queued whatever happens here: a row that cannot be closed is only logged. */
  private async completeAttempt(attempt: AutoBuildRow, jobId: string): Promise<void> {
    try {
      await this.attempts.complete(attempt.id, jobId);
      this.changed(attempt.userId);
    } catch (error) {
      this.logger.warn(
        `[read_along.auto_build] [fail] attemptId=${attempt.id} jobId=${jobId} step=record errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - queued read-along not recorded`,
      );
    }
  }

  private async failAttempt(attempt: AutoBuildRow, code: string): Promise<void> {
    try {
      await this.attempts.fail(attempt.id, code);
      this.changed(attempt.userId);
    } catch (error) {
      this.logger.warn(
        `[read_along.auto_build] [fail] attemptId=${attempt.id} step=record errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - refusal not recorded`,
      );
    }
  }

  private changed(ownerId: number): void {
    this.jobChanges.notify({ type: 'read-along-auto-build', ownerId, state: true });
  }
}
