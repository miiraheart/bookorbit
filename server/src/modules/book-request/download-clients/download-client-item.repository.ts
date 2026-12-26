import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../../db';
import * as schema from '../../../db/schema';
import { downloadClientItems, type DownloadClientItemRow } from '../../../db/schema';

type Db = NodePgDatabase<typeof schema>;

@Injectable()
export class DownloadClientItemRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async find(clientId: number, clientKeys: string[]): Promise<DownloadClientItemRow[]> {
    if (clientKeys.length === 0) return [];
    return this.db
      .select()
      .from(downloadClientItems)
      .where(and(eq(downloadClientItems.downloadClientId, clientId), inArray(downloadClientItems.clientKey, clientKeys)));
  }

  async record(clientId: number, clientKey: string, addedMark: string | null): Promise<void> {
    await this.db
      .insert(downloadClientItems)
      .values({ downloadClientId: clientId, clientKey, addedMark })
      .onConflictDoUpdate({
        target: [downloadClientItems.downloadClientId, downloadClientItems.clientKey],
        set: { addedMark, addedAt: new Date() },
      });
  }

  /** Only a mark nobody has read yet: one already stored is what a later copy is told apart by. */
  async fillMark(clientId: number, clientKey: string, addedMark: string): Promise<void> {
    await this.db
      .update(downloadClientItems)
      .set({ addedMark })
      .where(
        and(eq(downloadClientItems.downloadClientId, clientId), eq(downloadClientItems.clientKey, clientKey), isNull(downloadClientItems.addedMark)),
      );
  }

  async forgetUnmarked(clientId: number, clientKey: string): Promise<void> {
    await this.db
      .delete(downloadClientItems)
      .where(
        and(eq(downloadClientItems.downloadClientId, clientId), eq(downloadClientItems.clientKey, clientKey), isNull(downloadClientItems.addedMark)),
      );
  }

  async forget(clientId: number, clientKey: string): Promise<void> {
    await this.db
      .delete(downloadClientItems)
      .where(and(eq(downloadClientItems.downloadClientId, clientId), eq(downloadClientItems.clientKey, clientKey)));
  }
}
