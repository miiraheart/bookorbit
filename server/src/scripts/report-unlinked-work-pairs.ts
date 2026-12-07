import { writeFile } from 'node:fs/promises';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import { sanitizeLogValue } from '../common/utils/log-sanitize.utils';
import { createPostgresClientConfig } from '../db/postgres-connection-config';
import * as schema from '../db/schema';
import { findUnlinkedWorkPairs } from '../modules/work-match/work-match-pairs';
import { WorkMatchRepository, type WorkBookRow } from '../modules/work-match/work-match.repository';
import { databaseUrlFromEnv, READ_ONLY_NOTICE, renderUnlinkedPairsReport, summarizeUnlinkedPairs } from './unlinked-work-pairs-report';

const EVENT = 'work_match.report_unlinked_pairs';
const CHUNK_SIZE = 1_000;
const USAGE = 'Usage: node dist/scripts/report-unlinked-work-pairs.js <output.md>';

/**
 * Lists the ebook and audiobook records of one work that no book link joins yet, as the shared work
 * matcher sees them, for review before any backfill links them. Read-only: the session refuses writes.
 */
async function run(): Promise<void> {
  const outputPath = process.argv[2];
  if (!outputPath) {
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }
  const connectionString = databaseUrlFromEnv(process.env);
  if (!connectionString) {
    throw new Error('DATABASE_URL, or POSTGRES_USER, POSTGRES_PASSWORD and POSTGRES_DB, is required');
  }

  console.log(READ_ONLY_NOTICE);
  const pool = new Pool({ ...createPostgresClientConfig(connectionString, { max: 1 }), options: '-c default_transaction_read_only=on' });
  const db = drizzle(pool, { schema });
  try {
    const session = await pool.query<{ transaction_read_only: string }>('SHOW transaction_read_only');
    if (session.rows[0]?.transaction_read_only !== 'on') throw new Error('the database session is not read-only, refusing to run');

    const { books, libraries } = schema;
    const ids = (await db.select({ id: books.id }).from(books).where(eq(books.status, 'present')).orderBy(books.id)).map((row) => row.id);
    const repo = new WorkMatchRepository(db);
    const rows: WorkBookRow[] = [];
    for (let offset = 0; offset < ids.length; offset += CHUNK_SIZE) {
      rows.push(...(await repo.findBooks(ids.slice(offset, offset + CHUNK_SIZE), null)));
    }
    const libraryNames = new Map((await db.select({ id: libraries.id, name: libraries.name }).from(libraries)).map((row) => [row.id, row.name]));

    const pairs = findUnlinkedWorkPairs(rows);
    await writeFile(outputPath, renderUnlinkedPairsReport({ pairs, rows, libraryNames, generatedAt: new Date() }), 'utf8');
    console.log(`[${EVENT}] [end] books=${rows.length} output="${sanitizeLogValue(outputPath)}" - ${summarizeUnlinkedPairs(pairs)}`);
  } finally {
    await pool.end();
  }
}

void run().catch((error: unknown) => {
  console.error(
    `[${EVENT}] [fail] errorClass=${error instanceof Error ? error.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : error)}"`,
  );
  process.exitCode = 1;
});
