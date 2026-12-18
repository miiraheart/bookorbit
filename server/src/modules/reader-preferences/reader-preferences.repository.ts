import { Inject, Injectable } from '@nestjs/common';
import type { CustomReaderTheme } from '@bookorbit/types';
import { and, eq, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';

import type { DefaultsSeen, Tx } from './custom-themes.repository';
import type { StoredInOrder, WrittenInOrder } from './reader-settings-ordering';

/**
 * Kept in the epub defaults row as it was when custom themes moved to their own table: never written,
 * dropped or reset there any more, so the old copy stays for a rollback.
 */
const FROZEN_DEFAULT_KEYS = ['customThemes'];

type Db = NodePgDatabase<typeof schema>;

@Injectable()
export class ReaderPreferencesRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async findPreference(userId: number, bookFileId: number) {
    return this.db.query.readerPreferences.findFirst({
      where: and(eq(schema.readerPreferences.userId, userId), eq(schema.readerPreferences.bookFileId, bookFileId)),
    });
  }

  /**
   * One save of a book's settings, in the order the changes were made. The clock row is created if
   * missing and locked first, so two saves of the same book (one may be a reset) run one after the
   * other even when neither row exists yet. `decide` gets what is stored and returns what to keep.
   */
  async savePreferenceInOrder(userId: number, bookFileId: number, decide: (stored: StoredInOrder) => WrittenInOrder): Promise<WrittenInOrder> {
    return this.db.transaction(async (tx) => {
      // The book file first, as a duplicate file merge locks it before the clock rows: the same order,
      // so a save and a merge of the same file wait for each other instead of deadlocking.
      await tx.execute(sql`select 1 from ${schema.bookFiles} where ${schema.bookFiles.id} = ${bookFileId} for key share`);
      const [clock] = await tx
        .insert(schema.readerPreferenceClocks)
        .values({ userId, bookFileId })
        .onConflictDoUpdate({
          target: [schema.readerPreferenceClocks.userId, schema.readerPreferenceClocks.bookFileId],
          set: { userId: sql`excluded.user_id` },
        })
        .returning({ resetAt: schema.readerPreferenceClocks.resetAt, keyTimes: schema.readerPreferenceClocks.keyTimes });
      const where = and(eq(schema.readerPreferences.userId, userId), eq(schema.readerPreferences.bookFileId, bookFileId));
      const row = await tx.query.readerPreferences.findFirst({ where });
      const next = decide({
        settings: (row?.settings as Record<string, unknown> | undefined) ?? null,
        rowChangedAt: row ? row.updatedAt.getTime() : null,
        clock: { resetAt: clock!.resetAt, keyTimes: clock!.keyTimes },
      });

      if (next.settings === null) await tx.delete(schema.readerPreferences).where(where);
      else {
        const now = new Date();
        await tx
          .insert(schema.readerPreferences)
          .values({ userId, bookFileId, settings: next.settings, updatedAt: now })
          .onConflictDoUpdate({
            target: [schema.readerPreferences.userId, schema.readerPreferences.bookFileId],
            set: { settings: next.settings, updatedAt: now },
          });
      }
      await tx
        .update(schema.readerPreferenceClocks)
        .set({ resetAt: next.clock.resetAt, keyTimes: next.clock.keyTimes })
        .where(and(eq(schema.readerPreferenceClocks.userId, userId), eq(schema.readerPreferenceClocks.bookFileId, bookFileId)));
      return next;
    });
  }

  async findAllDefaults(userId: number) {
    return this.db.query.readerDefaultPreferences.findMany({
      where: eq(schema.readerDefaultPreferences.userId, userId),
    });
  }

  /**
   * The same for the default settings of a format. For epub, `themes` runs after the clock row is
   * locked and before the settings are decided (the order every custom theme save takes too), and
   * the list it returns comes back with what was written.
   */
  async saveDefaultInOrder(
    userId: number,
    formatGroup: string,
    decide: (stored: StoredInOrder) => WrittenInOrder,
    themes?: (tx: Tx, defaults: DefaultsSeen) => Promise<CustomReaderTheme[]>,
  ): Promise<WrittenInOrder & { themes?: CustomReaderTheme[] }> {
    return this.db.transaction(async (tx) => {
      const [clock] = await tx
        .insert(schema.readerDefaultClocks)
        .values({ userId, formatGroup })
        .onConflictDoUpdate({
          target: [schema.readerDefaultClocks.userId, schema.readerDefaultClocks.formatGroup],
          set: { userId: sql`excluded.user_id` },
        })
        .returning({ resetAt: schema.readerDefaultClocks.resetAt, keyTimes: schema.readerDefaultClocks.keyTimes });
      const where = and(eq(schema.readerDefaultPreferences.userId, userId), eq(schema.readerDefaultPreferences.formatGroup, formatGroup));
      const row = await tx.query.readerDefaultPreferences.findFirst({ where });
      const storedSettings = (row?.settings as Record<string, unknown> | undefined) ?? null;
      const rowChangedAt = row ? row.updatedAt.getTime() : null;
      const themeList = themes ? await themes(tx, { settings: storedSettings, rowChangedAt, keyTimes: clock!.keyTimes }) : undefined;
      const decided = decide({ settings: storedSettings, rowChangedAt, clock: { resetAt: clock!.resetAt, keyTimes: clock!.keyTimes } });
      const frozen = Object.fromEntries(
        FROZEN_DEFAULT_KEYS.filter((key) => storedSettings && Object.hasOwn(storedSettings, key)).map((key) => [key, storedSettings![key]]),
      );
      const next: WrittenInOrder = Object.keys(frozen).length === 0 ? decided : { ...decided, settings: { ...(decided.settings ?? {}), ...frozen } };

      if (next.settings === null) await tx.delete(schema.readerDefaultPreferences).where(where);
      else {
        const now = new Date();
        await tx
          .insert(schema.readerDefaultPreferences)
          .values({ userId, formatGroup, settings: next.settings, updatedAt: now })
          .onConflictDoUpdate({
            target: [schema.readerDefaultPreferences.userId, schema.readerDefaultPreferences.formatGroup],
            set: { settings: next.settings, updatedAt: now },
          });
      }
      await tx
        .update(schema.readerDefaultClocks)
        .set({ resetAt: next.clock.resetAt, keyTimes: next.clock.keyTimes })
        .where(and(eq(schema.readerDefaultClocks.userId, userId), eq(schema.readerDefaultClocks.formatGroup, formatGroup)));
      return themeList ? { ...next, themes: themeList } : next;
    });
  }
}
