import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../../db';
import * as schema from '../../../db/schema';
import type { RequestAutomationTrigger } from '../../../db/schema';

type Db = NodePgDatabase<typeof schema>;

export interface RequestAutomationDeferral {
  requestId: number;
  trigger: RequestAutomationTrigger;
}

const deferrals = schema.requestAutomationDeferrals;

@Injectable()
export class RequestAutomationDeferralRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** The first trigger stays: it says who was waiting, and its place in line is kept. */
  async defer(requestId: number, trigger: RequestAutomationTrigger): Promise<void> {
    await this.db.insert(deferrals).values({ requestId, trigger }).onConflictDoNothing({ target: deferrals.requestId });
  }

  /**
   * Removes and returns the oldest deferral. Removed before its attempt runs, so an attempt held
   * again writes a fresh row that this drain cannot delete; two servers never take the same row.
   */
  async takeNext(): Promise<RequestAutomationDeferral | null> {
    const result = await this.db.execute<{ request_id: number; trigger: RequestAutomationTrigger }>(sql`
      delete from ${deferrals}
      where ${deferrals.requestId} = (
        select d.request_id from request_automation_deferrals d
        order by d.created_at, d.request_id
        limit 1
        for update skip locked
      )
      returning ${deferrals.requestId} as request_id, ${deferrals.trigger} as trigger
    `);
    const row = result.rows[0];
    return row ? { requestId: Number(row.request_id), trigger: row.trigger } : null;
  }
}
