import { Inject, Injectable } from '@nestjs/common';
import { isCustomReaderTheme, type CustomReaderTheme } from '@bookorbit/types';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { applyThemeChange, type StoredTheme, type ThemeChange, type ThemeChangeResult } from './custom-themes-order';

type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** The epub account defaults as a theme transaction finds them: the old list lives there until imported. */
export interface DefaultsSeen {
  settings: Record<string, unknown> | null;
  rowChangedAt: number | null;
  keyTimes: Record<string, number>;
}

/** A user's themes inside one transaction, after the set row was locked and the old list imported. */
export interface ThemeSession {
  stored: StoredTheme[];
  apply: (decide: (stored: StoredTheme[], nextPosition: number) => ThemeChangeResult) => Promise<ThemeChangeResult>;
}

export function liveThemes(stored: StoredTheme[]): CustomReaderTheme[] {
  return stored
    .filter((theme) => theme.deletedAt === null)
    .sort((a, b) => a.position - b.position)
    .map(({ themeId, name, bg, fg, link, highlight }) => ({ id: themeId, name, bg, fg, link, highlight }));
}

function storedOf(row: schema.ReaderCustomTheme): StoredTheme {
  const { themeId, name, bg, fg, link, highlight, position, changedAt, deletedAt } = row;
  return { themeId, name, bg, fg, link, highlight, position, changedAt, deletedAt };
}

@Injectable()
export class CustomThemesRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * Locks the user's theme set row and, the first time, moves the list kept in the epub account
   * defaults into the table. Callers that also save the epub defaults lock their clock row first;
   * every theme transaction takes the same order, so two of them wait instead of deadlocking.
   */
  async session(tx: Tx, userId: number, defaults: DefaultsSeen, now: number): Promise<ThemeSession> {
    const [set] = await tx
      .insert(schema.readerCustomThemeSets)
      .values({ userId })
      .onConflictDoUpdate({ target: schema.readerCustomThemeSets.userId, set: { userId: sql`excluded.user_id` } })
      .returning();
    const rows = await tx.select().from(schema.readerCustomThemes).where(eq(schema.readerCustomThemes.userId, userId));
    let stored = rows.map(storedOf);
    let nextPosition = set!.nextPosition;

    const write = async (result: ThemeChangeResult) => {
      const changed = result.writes.filter((theme) => result.changed.includes(theme.themeId));
      for (const theme of changed) {
        const values = { userId, ...theme };
        await tx
          .insert(schema.readerCustomThemes)
          .values(values)
          .onConflictDoUpdate({ target: [schema.readerCustomThemes.userId, schema.readerCustomThemes.themeId], set: values });
      }
      if (result.purged.length > 0) {
        await tx
          .delete(schema.readerCustomThemes)
          .where(and(eq(schema.readerCustomThemes.userId, userId), inArray(schema.readerCustomThemes.themeId, result.purged)));
      }
      stored = result.writes;
      nextPosition = result.nextPosition;
      await tx.update(schema.readerCustomThemeSets).set({ nextPosition }).where(eq(schema.readerCustomThemeSets.userId, userId));
    };

    if (set!.importedAt === null) {
      const list = Array.isArray(defaults.settings?.customThemes) ? (defaults.settings.customThemes as unknown[]).filter(isCustomReaderTheme) : [];
      const at = defaults.keyTimes.customThemes ?? defaults.rowChangedAt ?? now;
      const change: ThemeChange = { set: {}, unset: [], times: {}, createOnly: [] };
      for (const { id, ...content } of list) {
        change.set[id] = content;
        change.times[id] = at;
        change.createOnly.push(id);
      }
      await write(applyThemeChange(stored, change, { nextPosition }));
      await tx.update(schema.readerCustomThemeSets).set({ importedAt: now }).where(eq(schema.readerCustomThemeSets.userId, userId));
    }

    const session: ThemeSession = {
      get stored() {
        return stored;
      },
      apply: async (decide) => {
        const result = decide(stored, nextPosition);
        await write(result);
        return result;
      },
    };
    return session;
  }

  /** Runs `work` on the user's themes in one transaction, the epub defaults clock row locked first. */
  async inOrder<T>(userId: number, now: number, work: (session: ThemeSession) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      const defaults = await lockEpubDefaults(tx, userId);
      return work(await this.session(tx, userId, defaults, now));
    });
  }
}

/** Creates and locks the epub defaults clock row, and reads the defaults the theme import needs. */
export async function lockEpubDefaults(tx: Tx, userId: number): Promise<DefaultsSeen> {
  const [clock] = await tx
    .insert(schema.readerDefaultClocks)
    .values({ userId, formatGroup: 'epub' })
    .onConflictDoUpdate({
      target: [schema.readerDefaultClocks.userId, schema.readerDefaultClocks.formatGroup],
      set: { userId: sql`excluded.user_id` },
    })
    .returning({ keyTimes: schema.readerDefaultClocks.keyTimes });
  const row = await tx.query.readerDefaultPreferences.findFirst({
    where: and(eq(schema.readerDefaultPreferences.userId, userId), eq(schema.readerDefaultPreferences.formatGroup, 'epub')),
  });
  return {
    settings: (row?.settings as Record<string, unknown> | undefined) ?? null,
    rowChangedAt: row ? row.updatedAt.getTime() : null,
    keyTimes: clock!.keyTimes,
  };
}
