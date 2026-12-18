import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../../db';
import * as schema from '../../../db/schema';
import type { RequestAutomationTrigger } from '../../../db/schema';

type Db = NodePgDatabase<typeof schema>;

export interface RequestAutomationDeferral {
  requestId: number;
  trigger: RequestAutomationTrigger;
  /** The claim the attempt runs under; the row goes only with it. */
  claim: string;
}

const deferrals = schema.requestAutomationDeferrals;

@Injectable()
export class RequestAutomationDeferralRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * The first trigger stays: it says who was waiting, and its place in line is kept. A request deferred again while
   * a drain runs its attempt loses that drain's claim, so the drain cannot remove it when the attempt ends.
   */
  async defer(requestId: number, trigger: RequestAutomationTrigger): Promise<void> {
    await this.db
      .insert(deferrals)
      .values({ requestId, trigger })
      .onConflictDoUpdate({ target: deferrals.requestId, set: { claimId: sql`null`, claimedAt: sql`null` } });
  }

  /**
   * Claims the oldest deferral nobody runs: unclaimed, or claimed before `staleBefore` by a run that stopped. The row
   * stays until `finish`, so an attempt cut off by a crash is taken up again; two servers never claim the same row.
   */
  async claimNext(staleBefore: Date): Promise<RequestAutomationDeferral | null> {
    const result = await this.db.execute<{ request_id: number; trigger: RequestAutomationTrigger; claim_id: string }>(sql`
      update ${deferrals}
      set claim_id = gen_random_uuid(), claimed_at = now()
      where ${deferrals.requestId} = (
        select d.request_id from request_automation_deferrals d
        where d.claim_id is null or d.claimed_at < ${staleBefore.toISOString()}
        order by d.created_at, d.request_id
        limit 1
        for update skip locked
      )
      returning ${deferrals.requestId} as request_id, ${deferrals.trigger} as trigger, ${deferrals.claimId} as claim_id
    `);
    const row = result.rows[0];
    return row ? { requestId: Number(row.request_id), trigger: row.trigger, claim: row.claim_id } : null;
  }

  /** Removes a deferral once its attempt ran, unless it was deferred again or taken up by another run meanwhile. */
  async finish(requestId: number, claim: string): Promise<void> {
    await this.db.delete(deferrals).where(and(eq(deferrals.requestId, requestId), eq(deferrals.claimId, claim)));
  }
}
