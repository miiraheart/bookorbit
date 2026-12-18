import { sql } from 'drizzle-orm';
import { bigint, check, integer, pgTable, primaryKey, varchar } from 'drizzle-orm/pg-core';

import { users } from './auth';

/**
 * One row per user who has custom page colours: locked first by every theme write (it keeps the
 * limit of 12 under concurrent adds), marks that the old list in the reader defaults was imported,
 * and hands out the order of new themes.
 */
export const readerCustomThemeSets = pgTable('reader_custom_theme_sets', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  importedAt: bigint('imported_at', { mode: 'number' }),
  nextPosition: integer('next_position').notNull().default(0),
});

/**
 * A reader's custom page colours, one row per theme. A deleted theme stays as a tombstone with its
 * content, so a late older edit or an older client's list cannot bring it back.
 */
export const readerCustomThemes = pgTable(
  'reader_custom_themes',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    themeId: varchar('theme_id', { length: 32 }).notNull(),
    name: varchar('name', { length: 40 }).notNull(),
    bg: varchar('bg', { length: 7 }).notNull(),
    fg: varchar('fg', { length: 7 }).notNull(),
    link: varchar('link', { length: 7 }).notNull(),
    highlight: varchar('highlight', { length: 7 }).notNull(),
    position: integer('position').notNull(),
    changedAt: bigint('changed_at', { mode: 'number' }).notNull(),
    deletedAt: bigint('deleted_at', { mode: 'number' }),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.themeId] }),
    check('reader_custom_themes_theme_id_chk', sql`${t.themeId} ~ '^[a-z0-9-]{1,32}$'`),
    check('reader_custom_themes_name_chk', sql`char_length(btrim(${t.name})) between 1 and 40`),
    check(
      'reader_custom_themes_colours_chk',
      sql`${t.bg} ~ '^#[0-9a-f]{6}$' and ${t.fg} ~ '^#[0-9a-f]{6}$' and ${t.link} ~ '^#[0-9a-f]{6}$' and ${t.highlight} ~ '^#[0-9a-f]{6}$'`,
    ),
  ],
);

export type ReaderCustomTheme = typeof readerCustomThemes.$inferSelect;
export type ReaderCustomThemeSet = typeof readerCustomThemeSets.$inferSelect;
