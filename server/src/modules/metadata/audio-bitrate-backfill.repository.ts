import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNull } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import { METADATA_AUDIO_FORMATS } from './metadata-extraction.service';

type Db = NodePgDatabase<typeof schema>;

@Injectable()
export class AudioBitrateBackfillRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  audioFilesWithoutBitrate(afterId: number, limit: number): Promise<Array<{ id: number; absolutePath: string }>> {
    const files = schema.bookFiles;
    return this.db
      .select({ id: files.id, absolutePath: files.absolutePath })
      .from(files)
      .where(and(gt(files.id, afterId), eq(files.role, 'content'), inArray(files.format, [...METADATA_AUDIO_FORMATS]), isNull(files.bitrateKbps)))
      .orderBy(asc(files.id))
      .limit(limit);
  }
}
