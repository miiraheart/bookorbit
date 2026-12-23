import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, serial, timestamp, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import type { IndexerPluginRunKind, IndexerPluginRunStatus } from '@bookorbit/types';

import { users } from './auth';

/**
 * One install, update or restore of an indexer plugin. The plugin file itself never lands here:
 * only its digest, so a row cannot be turned into code by writing to the database.
 */
export const requestIndexerPluginRuns = pgTable(
  'request_indexer_plugin_runs',
  {
    id: serial('id').primaryKey(),
    kind: varchar('kind', { length: 12 }).$type<IndexerPluginRunKind>().notNull(),
    pluginType: varchar('plugin_type', { length: 64 }).notNull(),
    /** The folder under the plugin root; a plugin that failed to load is known by its folder alone. */
    directory: varchar('directory', { length: 128 }).notNull(),
    label: varchar('label', { length: 200 }),
    fromVersion: varchar('from_version', { length: 64 }),
    toVersion: varchar('to_version', { length: 64 }),
    sourceSha256: varchar('source_sha256', { length: 64 }),
    status: varchar('status', { length: 12 }).$type<IndexerPluginRunStatus>().notNull().default('queued'),
    errorCode: varchar('error_code', { length: 50 }),
    requestedByUserId: integer('requested_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
  },
  (t) => [
    // One plugin file is replaced at a time: a second run for the same folder waits behind the first.
    uniqueIndex('request_indexer_plugin_runs_running_uidx')
      .on(t.directory)
      .where(sql`${t.status} = 'running'`),
    index('request_indexer_plugin_runs_status_created_idx').on(t.status, t.createdAt),
    index('request_indexer_plugin_runs_finished_idx').on(sql`${t.finishedAt} desc`, sql`${t.id} desc`),
    check('request_indexer_plugin_runs_status_chk', sql`${t.status} in ('queued', 'running', 'completed', 'failed', 'cancelled')`),
    check('request_indexer_plugin_runs_kind_chk', sql`${t.kind} in ('install', 'update', 'auto-update', 'restore')`),
  ],
);

export type RequestIndexerPluginRun = typeof requestIndexerPluginRuns.$inferSelect;
