import { readdir, readFile } from 'fs/promises';
import { join, relative } from 'path';

import { JOB_TYPES } from '@bookorbit/types';

/**
 * Fork rule: work that runs on its own (a schedule, an interval, a worker loop) shows on the Jobs
 * page, with every state it can be in. A module that schedules work therefore owns a job source,
 * or is named below with the reason it has none.
 */

/** Upstream housekeeping and internals, as shipped in v3.12.0 and v3.13.0. Not ours to change; nothing is added here for fork code. */
const UPSTREAM_WITHOUT_JOB: Record<string, string> = {
  'src/modules/ai/ai-budget.service.ts': 'budget counters',
  'src/modules/ai/ai-connection-test.service.ts': 'connection probes',
  'src/modules/ai/ai-usage-fold.job.ts': 'usage roll-up',
  'src/modules/api-key/api-key-cleanup.job.ts': 'cleanup',
  'src/modules/audit/audit-cleanup.job.ts': 'cleanup',
  'src/modules/auth/oidc/oidc-cleanup.job.ts': 'cleanup',
  'src/modules/book/delivery-hash-registration.service.ts': 'hash bookkeeping',
  'src/modules/kobo/services/kobo-download-hash-registration.service.ts': 'hash bookkeeping',
  'src/modules/metadata-cache/metadata-cache-sweeper.service.ts': 'cleanup',
  'src/modules/metadata-http-provider/metadata-http-provider.service.ts': 'provider throttle timer',
  'src/modules/notification/notification-cleanup.job.ts': 'cleanup',
  'src/modules/reading-help/reading-help.controller.ts': 'stream keep-alive',
  'src/modules/reading-help/reading-help.service.ts': 'cleanup',
  'src/modules/seed/cleanup.service.ts': 'cleanup',
  'src/modules/story-guides/copies/story-guide-copies.service.ts': 'wakes story guide copies, whose AI jobs show through the story guide job source',
  'src/modules/story-guides/fixes/story-guide-fixes.service.ts': 'tombstone cleanup',
  'src/modules/upload/upload-session.service.ts': 'cleanup',
  'src/modules/user-statistics/user-statistics-aggregation.job.ts': 'statistics roll-up',
};

/**
 * Fork work that still runs unseen. Each entry is a debt with its tracker id: give the module a job
 * source, then delete the entry and lower the ceiling. Nothing is added here.
 */
const FORK_WITHOUT_JOB_YET: Record<string, string> = {
  'src/modules/book-complete/book-completion.service.ts': 'bookorbit-fork-74i',
  'src/modules/discover/discover-refresh.job.ts': 'bookorbit-fork-74i',
  'src/modules/read-aloud-pairs/read-along-book-states.service.ts': 'bookorbit-fork-74i',
};
const FORK_DEBT_CEILING = 3;

const SCHEDULES = /@SystemCron\(|@Cron\(|@Interval\(|@Timeout\(|\bsetInterval\(/;
const JOB_SOURCE_TYPE = /readonly type = '([a-z0-9-]+)' as const/;

async function listFilesRecursive(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true });
  const files = await Promise.all(
    entries.map((entry) => {
      const fullPath = join(root, entry.name);
      return entry.isDirectory() ? listFilesRecursive(fullPath) : Promise.resolve([fullPath]);
    }),
  );
  return files.flat();
}

function moduleOf(path: string): string {
  return path.split('/')[2]!;
}

describe('Background work is visible', () => {
  const modulesRoot = join(process.cwd(), 'src/modules');

  async function survey() {
    const files = (await listFilesRecursive(modulesRoot)).map((file) => relative(process.cwd(), file));
    const sources = files.filter((file) => file.endsWith('-job-source.ts') && !file.includes('/testing/') && moduleOf(file) !== 'jobs');
    const scheduling: string[] = [];
    for (const file of files) {
      if (!file.endsWith('.ts') || /\.(test|spec)\.ts$/.test(file) || file.endsWith('-job-source.ts')) continue;
      if (SCHEDULES.test(await readFile(file, 'utf8'))) scheduling.push(file);
    }
    return { sources, scheduling };
  }

  it('gives every module that schedules work a job source, or names why it has none', async () => {
    const { sources, scheduling } = await survey();
    const withSource = new Set(sources.map(moduleOf));
    const unseen = scheduling.filter((file) => !withSource.has(moduleOf(file))).sort();
    const named = [...Object.keys(UPSTREAM_WITHOUT_JOB), ...Object.keys(FORK_WITHOUT_JOB_YET)].sort();
    // A file missing from the right side is new unseen work: give its module a job source.
    // A file missing from the left side got its job source, or is gone: delete its entry.
    expect(unseen).toEqual(named);
  });

  it('never lets the fork debt grow', () => {
    expect(Object.keys(FORK_WITHOUT_JOB_YET).length).toBeLessThanOrEqual(FORK_DEBT_CEILING);
    expect(Object.values(FORK_WITHOUT_JOB_YET).every((id) => /^bookorbit-fork-[a-z0-9.]+$/.test(id))).toBe(true);
  });

  it('declares every job source type, once', async () => {
    const { sources } = await survey();
    const types: string[] = [];
    for (const file of sources) {
      const match = JOB_SOURCE_TYPE.exec(await readFile(file, 'utf8'));
      expect(match, `${file} names its type as: readonly type = '...' as const`).not.toBeNull();
      types.push(match![1]!);
    }
    expect(types.filter((type) => !(JOB_TYPES as readonly string[]).includes(type))).toEqual([]);
    expect([...new Set(types)].length).toBe(types.length);
    expect([...JOB_TYPES].filter((type) => !types.includes(type))).toEqual([]);
  });
});
