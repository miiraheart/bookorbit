import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { SystemCron } from '../../common/decorators/system-cron.decorator';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import { users } from '../../db/schema';
import { PushService } from '../push/push.service';
import { ReversoClient } from './reverso/reverso.client';
import { ReversoUnavailableError } from './reverso/reverso.pacer';

type Db = NodePgDatabase<typeof schema>;

/** A word Reverso always knows, in a sentence, to tell "Reverso is down" from "this word is odd". */
export const HEALTH_WORD = { word: 'maison', sentence: 'La maison est grande.', wordPos: 3 } as const;

/**
 * Once a day, one known word is looked up. When Reverso does not answer as expected, admins get a
 * web push, so a lookup that stops working is noticed before the next lesson.
 */
@Injectable()
export class WordsHealthService {
  private readonly logger = new Logger(WordsHealthService.name);

  constructor(
    private readonly reverso: ReversoClient,
    private readonly push: PushService,
    @Inject(DB) private readonly db: Db,
  ) {}

  @SystemCron('0 15 9 * * *')
  async dailyCheck(): Promise<boolean> {
    const status = this.reverso.status();
    if (status.state === 'capped') return true;
    try {
      const parsed = await this.reverso.translateWord(HEALTH_WORD.word, HEALTH_WORD.sentence, HEALTH_WORD.wordPos, 'fr-en');
      if (parsed.translations.length === 0) throw new Error('Reverso returned no translation for a known word');
      this.logger.log(`[words.health] [end] ok=true translations=${parsed.translations.length} - Reverso answered`);
      return true;
    } catch (error) {
      const reason =
        error instanceof ReversoUnavailableError ? 'Reverso did not answer as expected' : error instanceof Error ? error.message : String(error);
      this.logger.warn(`[words.health] [fail] reason="${reason}" - Reverso health check failed, telling admins`);
      await this.notifyAdmins(reason);
      return false;
    }
  }

  private async notifyAdmins(reason: string): Promise<void> {
    const admins = await this.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.isSuperuser, true), eq(users.active, true)));
    await this.push.sendToUsers(
      admins.map(({ id }) => ({
        userId: id,
        message: {
          title: 'Words: Reverso lookups failing',
          body: `${reason}. Saved words still work; lookups are paused and retried.`,
          url: '/words',
          tag: 'words-reverso-health',
        },
      })),
    );
  }
}
