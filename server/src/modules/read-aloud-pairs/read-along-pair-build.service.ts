import { BadRequestException, ConflictException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { READ_ALOUD_LANGUAGE_REQUIRED_ERROR, type ReadAloudJob } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { ReadAloudService } from '../read-aloud/read-aloud.service';
import { UserPreferencesService } from '../user-preferences/user-preferences.service';
import { ReadAloudMatchIndexRepository } from './read-aloud-match-index.repository';

function errorCodeOf(error: BadRequestException): unknown {
  const body = error.getResponse();
  return typeof body === 'object' && body !== null ? (body as { errorCode?: unknown }).errorCode : undefined;
}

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
export class ReadAlongPairBuildService {
  private readonly logger = new Logger(ReadAlongPairBuildService.name);

  constructor(
    private readonly readAloud: ReadAloudService,
    private readonly preferences: UserPreferencesService,
    private readonly files: ReadAloudMatchIndexRepository,
  ) {}

  /** Whether the audiobook already has a read-along made from this EPUB, or any read-along when none is named. */
  async hasReadAlongFrom(audiobookBookId: number, ebookFileId: number | null): Promise<boolean> {
    const outputs = await this.files.findReadAlongOutputs([audiobookBookId]);
    return outputs.some((output) => ebookFileId === null || output.epubFileId === ebookFileId);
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
    try {
      const { autoBuildPairs } = await this.preferences.getReadAloudPreferences(user.id);
      if (autoBuildPairs !== true) return;
      const job = await this.build(source, user);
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
    }
  }
}
