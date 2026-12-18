import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { JobView } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { afterPosition, keysetOrder, microseconds, type JobKey, type JobPosition, type KeysetColumns } from '../jobs/job-keyset';

type Db = NodePgDatabase<typeof schema>;
type WorkHoldRow = schema.WorkHoldRow;

const holds = schema.workHolds;

export type ActiveWorkHold = Pick<WorkHoldRow, 'id' | 'expiresAt' | 'acknowledgedAt'>;

export interface WorkHoldPageQuery {
  view: JobView;
  cutoffAt: Date;
  after: JobPosition | null;
  typeIndex: number;
  limit: number;
}

export type WorkHoldPageRow = Pick<WorkHoldRow, 'id' | 'status' | 'createdAt' | 'expiresAt' | 'endedAt'> & { key: JobKey };

const PAGE_COLUMNS = {
  id: holds.id,
  status: holds.status,
  createdAt: holds.createdAt,
  expiresAt: holds.expiresAt,
  endedAt: holds.endedAt,
};

/** Active holds sit with the paused band of the Queue. */
const PAUSED_GROUP = 2;

/** Every time is compared to the database clock, the one the deploy writes `expires_at` with. */
@Injectable()
export class WorkHoldRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Ends active holds past their expiry; the ids it ended. */
  async expireStale(): Promise<string[]> {
    const rows = await this.db
      .update(holds)
      .set({ status: 'expired', endedAt: sql`now()`, endReason: 'expired' })
      .where(and(eq(holds.status, 'active'), sql`${holds.expiresAt} <= now()`))
      .returning({ id: holds.id });
    return rows.map((row) => row.id);
  }

  async findActive(): Promise<ActiveWorkHold | null> {
    const [row] = await this.db
      .select({ id: holds.id, expiresAt: holds.expiresAt, acknowledgedAt: holds.acknowledgedAt })
      .from(holds)
      .where(and(eq(holds.status, 'active'), sql`${holds.expiresAt} > now()`))
      .limit(1);
    return row ?? null;
  }

  /** Tells the deploy, which waits for this, that the running app has seen its hold. */
  async acknowledge(id: string): Promise<void> {
    await this.db
      .update(holds)
      .set({ acknowledgedAt: sql`now()` })
      .where(and(eq(holds.id, id), isNull(holds.acknowledgedAt)));
  }

  /** Ends an active hold early on an admin's word. False when it had already ended. */
  async lift(id: string, userId: number): Promise<boolean> {
    const rows = await this.db
      .update(holds)
      .set({ status: 'cancelled', endedAt: sql`now()`, endedByUserId: userId, endReason: 'lifted' })
      .where(and(eq(holds.id, id), eq(holds.status, 'active')))
      .returning({ id: holds.id });
    return rows.length > 0;
  }

  async findStatuses(ids: readonly string[]): Promise<Array<Pick<WorkHoldRow, 'id' | 'status'>>> {
    if (ids.length === 0) return [];
    return await this.db
      .select({ id: holds.id, status: holds.status })
      .from(holds)
      .where(inArray(holds.id, [...ids]));
  }

  /** A page of holds for the Jobs area. A hold never waits on a person, so Needs you is empty. */
  async pageForJobs(query: WorkHoldPageQuery): Promise<WorkHoldPageRow[]> {
    if (query.view === 'needs-you') return [];
    return query.view === 'queue' ? await this.activePage(query) : await this.endedPage(query);
  }

  async countForJobs(cutoffAt: Date): Promise<{ active: number; failed: number }> {
    const [row] = await this.db
      .select({
        active: sql<number>`count(*) filter (where ${holds.status} = 'active')`.mapWith(Number),
        failed: sql<number>`count(*) filter (where ${this.failedShown(cutoffAt)})`.mapWith(Number),
      })
      .from(holds)
      .where(or(eq(holds.status, 'active'), this.failedShown(cutoffAt)));
    return { active: row?.active ?? 0, failed: row?.failed ?? 0 };
  }

  private async activePage(query: WorkHoldPageQuery): Promise<WorkHoldPageRow[]> {
    const at = microseconds(sql`${holds.createdAt}`);
    const columns: KeysetColumns = {
      prefix: [
        { kind: 'number', expr: sql`${PAUSED_GROUP}::int` },
        { kind: 'number', expr: sql`${0}::int` },
      ],
      suffix: [{ kind: 'number', expr: at }],
      id: { kind: 'uuid', expr: sql`${holds.id}` },
    };
    const rows = await this.db
      .select({ ...PAGE_COLUMNS, at })
      .from(holds)
      .where(and(eq(holds.status, 'active'), query.after ? afterPosition(columns, 'queue', query.after, query.typeIndex) : undefined))
      .orderBy(...keysetOrder(columns, 'queue'))
      .limit(query.limit);
    return rows.map(({ at: since, ...row }) => ({ ...row, key: { prefix: [PAUSED_GROUP, 0], suffix: [since], id: row.id } }));
  }

  /** Failed and History, newest end first. An ended hold always has `ended_at`, by the table's check. */
  private async endedPage(query: WorkHoldPageQuery): Promise<WorkHoldPageRow[]> {
    const columns: KeysetColumns = {
      prefix: [{ kind: 'time', expr: sql`${holds.endedAt}` }],
      suffix: [],
      id: { kind: 'uuid', expr: sql`${holds.id}` },
    };
    const ended = microseconds(sql`${holds.endedAt}`);
    const rows = await this.db
      .select({ ...PAGE_COLUMNS, ended })
      .from(holds)
      .where(
        and(
          query.view === 'failed' ? this.failedShown(query.cutoffAt) : this.historyShown(query.cutoffAt),
          query.after ? afterPosition(columns, query.view, query.after, query.typeIndex) : undefined,
        ),
      )
      .orderBy(...keysetOrder(columns, query.view))
      .limit(query.limit);
    return rows.map(({ ended: endedAt, ...row }) => ({ ...row, key: { prefix: [endedAt], suffix: [], id: row.id } }));
  }

  private failedShown(cutoffAt: Date): SQL {
    return and(eq(holds.status, 'expired'), sql`${holds.endedAt} > ${cutoffAt}`)!;
  }

  private historyShown(cutoffAt: Date): SQL {
    return or(inArray(holds.status, ['released', 'cancelled']), and(eq(holds.status, 'expired'), sql`${holds.endedAt} <= ${cutoffAt}`))!;
  }
}
