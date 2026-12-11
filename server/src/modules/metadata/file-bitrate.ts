import { eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';

/**
 * Stores one file's bitrate and nothing else, keeping its `updated_at`: a file whose bytes did not
 * change must not read as changed to anything that syncs on that timestamp (the column has an
 * on-update hook, so a plain update would move it).
 */
export async function writeFileBitrate(db: NodePgDatabase<typeof schema>, fileId: number, bitrateKbps: number): Promise<void> {
  await db
    .update(schema.bookFiles)
    .set({ bitrateKbps, updatedAt: sql`${schema.bookFiles.updatedAt}` })
    .where(eq(schema.bookFiles.id, fileId));
}
