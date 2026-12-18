import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { METADATA_AUDIO_FORMATS } from './metadata-extraction.service';

type Db = NodePgDatabase<typeof schema>;

@Injectable()
export class AudioBitrateBackfillRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** How many audio content files after `afterId` still have no bitrate: the run's total. */
  async countFilesWithoutBitrate(afterId: number): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(schema.bookFiles)
      .where(this.withoutBitrate(afterId));
    return row?.count ?? 0;
  }

  /** Audio content files with no bitrate yet, after `afterId`, in id order. */
  findFilesWithoutBitrate(afterId: number, limit: number): Promise<Array<{ id: number; absolutePath: string }>> {
    const files = schema.bookFiles;
    return this.db
      .select({ id: files.id, absolutePath: files.absolutePath })
      .from(files)
      .where(this.withoutBitrate(afterId))
      .orderBy(asc(files.id))
      .limit(limit);
  }

  private withoutBitrate(afterId: number) {
    const files = schema.bookFiles;
    return and(gt(files.id, afterId), eq(files.role, 'content'), inArray(files.format, [...METADATA_AUDIO_FORMATS]), isNull(files.bitrateKbps));
  }

  /**
   * Stores one file's bitrate and nothing else, keeping its `updated_at`: a file whose bytes did not
   * change must not read as changed to anything that syncs on that timestamp (the column has an
   * on-update hook, so a plain update would move it).
   */
  async writeBitrate(fileId: number, bitrateKbps: number): Promise<void> {
    await this.db
      .update(schema.bookFiles)
      .set({ bitrateKbps, updatedAt: sql`${schema.bookFiles.updatedAt}` })
      .where(eq(schema.bookFiles.id, fileId));
  }
}
