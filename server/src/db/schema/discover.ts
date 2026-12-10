import { index, integer, jsonb, pgTable, real, serial, text, timestamp, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import type { DiscoverAwardRole, DiscoverShelf } from '@bookorbit/types';

/** One outside book shown on the Discover page, shared by every feed that lists it. Ownership is never stored: it depends on the viewer. */
export const discoverItems = pgTable(
  'discover_items',
  {
    id: serial('id').primaryKey(),
    source: varchar('source', { length: 20 }).notNull(),
    sourceId: varchar('source_id', { length: 64 }).notNull(),
    title: text('title').notNull(),
    authors: jsonb('authors').$type<string[]>().notNull().default([]),
    coverUrl: text('cover_url'),
    description: text('description'),
    avgRating: real('avg_rating'),
    ratingsCount: integer('ratings_count'),
    publishedYear: integer('published_year'),
    language: varchar('language', { length: 10 }),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('discover_items_source_source_id_idx').on(t.source, t.sourceId)],
);

/** One appearance of an item in a feed, per tab the feed belongs to. A feed's rows are replaced together. */
export const discoverEntries = pgTable(
  'discover_entries',
  {
    id: serial('id').primaryKey(),
    feedKey: varchar('feed_key', { length: 80 }).notNull(),
    shelf: varchar('shelf', { length: 16 }).$type<DiscoverShelf>().notNull(),
    tab: varchar('tab', { length: 40 }).notNull(),
    itemId: integer('item_id')
      .notNull()
      .references(() => discoverItems.id, { onDelete: 'cascade' }),
    rank: integer('rank').notNull(),
    awardName: varchar('award_name', { length: 120 }),
    awardYear: integer('award_year'),
    awardRole: varchar('award_role', { length: 10 }).$type<DiscoverAwardRole>(),
  },
  (t) => [
    index('discover_entries_tab_shelf_rank_idx').on(t.tab, t.shelf, t.rank),
    index('discover_entries_feed_key_idx').on(t.feedKey),
    index('discover_entries_item_id_idx').on(t.itemId),
  ],
);

/** How each feed's last refresh went. A failed refresh keeps the feed's previous rows. */
export const discoverFeeds = pgTable('discover_feeds', {
  feedKey: varchar('feed_key', { length: 80 }).primaryKey(),
  lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
  lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
  lastError: text('last_error'),
  itemCount: integer('item_count').notNull().default(0),
});
