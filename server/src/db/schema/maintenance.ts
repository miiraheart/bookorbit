import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, serial, timestamp, uniqueIndex, varchar } from 'drizzle-orm/pg-core';

export type MaintenanceRunStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

/**
 * One attempt at a one-off maintenance task (a backfill run once per signature), so the Jobs page can
 * show it waiting, running or ended. A completed signature never runs again.
 */
export const maintenanceRuns = pgTable(
  'maintenance_runs',
  {
    id: serial('id').primaryKey(),
    taskKey: varchar('task_key', { length: 60 }).notNull(),
    /** What the task's work is for; a task whose signature changes runs again. */
    signature: varchar('signature', { length: 120 }).notNull(),
    status: varchar('status', { length: 20 }).$type<MaintenanceRunStatus>().notNull().default('queued'),
    attempt: integer('attempt').notNull().default(1),
    done: integer('done').notNull().default(0),
    total: integer('total'),
    failedCount: integer('failed_count').notNull().default(0),
    /** Counts the task reports that are not failures (files missing, say), shown with the outcome. */
    extra: jsonb('extra').$type<Record<string, number>>(),
    /** Where the work stopped, so a retry continues instead of starting over. */
    checkpoint: jsonb('checkpoint').$type<Record<string, unknown>>(),
    errorCode: varchar('error_code', { length: 50 }),
    /** The process driving a running row; every write of a running row is bound to it. */
    workerId: varchar('worker_id', { length: 80 }),
    notBefore: timestamp('not_before', { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('maintenance_runs_completed_uidx')
      .on(t.taskKey, t.signature)
      .where(sql`${t.status} = 'completed'`),
    // One waiting or running attempt per task and signature: asking again joins it.
    uniqueIndex('maintenance_runs_active_uidx')
      .on(t.taskKey, t.signature)
      .where(sql`${t.status} in ('queued', 'running')`),
    index('maintenance_runs_status_not_before_idx').on(t.status, t.notBefore),
    index('maintenance_runs_finished_idx').on(sql`${t.finishedAt} desc`, sql`${t.id} desc`),
    check('maintenance_runs_status_chk', sql`${t.status} in ('queued', 'running', 'completed', 'failed', 'cancelled')`),
  ],
);

export type MaintenanceRun = typeof maintenanceRuns.$inferSelect;
