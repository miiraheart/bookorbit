import { readdir, readFile } from 'fs/promises';
import { join, relative } from 'path';

import { JOB_TYPES } from '@bookorbit/types';

/**
 * Fork rule: work that runs on its own (a schedule, an interval, a worker loop) shows on the Jobs
 * page, with every state it can be in. A module that schedules work therefore owns a job source,
 * or is named below with the reason it has none.
 */

/** Upstream housekeeping and internals, as shipped in v3.12.0. Not ours to change; nothing is added here for fork code. */
const UPSTREAM_WITHOUT_JOB: Record<string, string> = {
  'src/modules/ai/ai-budget.service.ts': 'budget counters',
  'src/modules/ai/ai-connection-test.service.ts': 'connection probes',
  'src/modules/ai/ai-usage-fold.job.ts': 'usage roll-up',
  'src/modules/api-key/api-key-cleanup.job.ts': 'cleanup',
  'src/modules/audit/audit-cleanup.job.ts': 'cleanup',
  'src/modules/auth/oidc/oidc-cleanup.job.ts': 'cleanup',
  'src/modules/book/delivery-hash-registration.service.ts': 'hash bookkeeping',
  'src/modules/hardcover/hardcover-auto-sync-scheduler.service.ts': 'per-user auto-sync scheduler',
  'src/modules/kobo/services/kobo-download-hash-registration.service.ts': 'hash bookkeeping',
  'src/modules/metadata-cache/metadata-cache-sweeper.service.ts': 'cleanup',
  'src/modules/metadata-http-provider/metadata-http-provider.service.ts': 'provider throttle timer',
  'src/modules/notification/notification-cleanup.job.ts': 'cleanup',
  'src/modules/reading-help/reading-help.controller.ts': 'stream keep-alive',
  'src/modules/reading-help/reading-help.service.ts': 'cleanup',
  'src/modules/readwise/readwise-auto-sync-scheduler.service.ts': 'per-user auto-sync scheduler',
  'src/modules/seed/cleanup.service.ts': 'cleanup',
  'src/modules/storygraph/storygraph-auto-sync-scheduler.service.ts': 'per-user auto-sync scheduler',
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
  'src/modules/metadata/audio-bitrate-backfill.service.ts': 'bookorbit-fork-liud',
  'src/modules/read-aloud-pairs/read-along-book-states.service.ts': 'bookorbit-fork-74i',
};
const FORK_DEBT_CEILING = 4;

const SCHEDULES = /@SystemCron\(|@Cron\(|@Interval\(|@Timeout\(|\bsetInterval\(/;

/** A timer that is not an awaited delay: `new Promise((resolve) => setTimeout(resolve, ms))` is left out. */
const DETACHED_TIMER = /(?<![.\w])setTimeout\((?!\s*resolve\b)/;

type TimerKind = 'scheduler' | 'queue' | 'debounce' | 'timeout';

/**
 * Every file holding a detached timer, by what the timer does. Only a `scheduler` starts work on its own
 * (at boot or on a clock) and so falls under the job rule. A `queue` paces work a caller handed in, a
 * `debounce` gathers a burst of events into one, a `timeout` guards a wait.
 */
const TIMER_KINDS: Record<string, TimerKind> = {
  'src/modules/ai-jobs/ai-jobs.gateway.ts': 'debounce',
  'src/modules/ai/ai-client.service.ts': 'timeout',
  'src/modules/ai/ai-limiter.ts': 'queue',
  'src/modules/ai/ai-sse.ts': 'timeout',
  'src/modules/app-settings/app-settings.service.ts': 'timeout',
  'src/modules/app-settings/oidc-provider.service.ts': 'timeout',
  'src/modules/authors/author-enrichment-orchestrator.service.ts': 'debounce',
  'src/modules/authors/author-image-storage.service.ts': 'timeout',
  'src/modules/book-dock/book-dock-digest.service.ts': 'debounce',
  'src/modules/book-dock/book-dock-watcher.service.ts': 'debounce',
  'src/modules/book-dock/book-dock-work-queue.ts': 'queue',
  'src/modules/book-metadata-fetch/book-metadata-fetch-orchestrator.service.ts': 'debounce',
  'src/modules/book-request/download-clients/adapters/client-http.utils.ts': 'timeout',
  'src/modules/book-request/fulfillment/direct-download.service.ts': 'timeout',
  'src/modules/book-request/indexers/adapters/newznab.adapter.ts': 'timeout',
  'src/modules/book-request/indexers/plugins/plugin-update.service.ts': 'scheduler',
  'src/modules/book/delivery-artifact.service.ts': 'timeout',
  'src/modules/chapter-editor/chapter-pause.service.ts': 'timeout',
  'src/modules/cover/cover.service.ts': 'timeout',
  'src/modules/djvu/djvu-document.service.ts': 'timeout',
  'src/modules/djvu/djvu-process.ts': 'timeout',
  'src/modules/email/email-send-orchestrator.service.ts': 'queue',
  'src/modules/file-write/file-rename.service.ts': 'debounce',
  'src/modules/file-write/file-write.service.ts': 'debounce',
  'src/modules/file-write/formats/audio/ffmpeg-runner.ts': 'timeout',
  'src/modules/file-write/formats/pdf/pdf-worker-runner.ts': 'timeout',
  'src/modules/hardcover/hardcover-auto-sync-scheduler.service.ts': 'scheduler',
  'src/modules/jobs/jobs.gateway.ts': 'debounce',
  'src/modules/kobo/services/kepub-conversion.service.ts': 'timeout',
  'src/modules/metadata-fetch/metadata-fetch.service.ts': 'timeout',
  'src/modules/metadata-fetch/providers/provider-utils.ts': 'timeout',
  'src/modules/metadata-http-provider/metadata-provider-directory.service.ts': 'timeout',
  'src/modules/metadata/audio-bitrate-backfill.service.ts': 'scheduler',
  'src/modules/metadata/extractors/audio.extractor.ts': 'timeout',
  'src/modules/metadata/regex/regex-metadata.service.ts': 'timeout',
  'src/modules/read-aloud-pairs/read-along-book-states.service.ts': 'scheduler',
  'src/modules/readwise/readwise-auto-sync-scheduler.service.ts': 'scheduler',
  'src/modules/release-notes/release-notes.service.ts': 'timeout',
  'src/modules/scanner/book-changes-relay.service.ts': 'debounce',
  'src/modules/scanner/file-watcher.service.ts': 'debounce',
  'src/modules/scanner/scanner.service.ts': 'debounce',
  'src/modules/story-guides/copies/story-guide-copies.service.ts': 'queue',
  'src/modules/story-guides/sharing/story-guide-import-batches.service.ts': 'debounce',
  'src/modules/story-guides/sharing/story-guide-import-checks.service.ts': 'queue',
  'src/modules/story-guides/sharing/story-guide-waiting.service.ts': 'queue',
  'src/modules/story-guides/story-guides.gateway.ts': 'debounce',
  'src/modules/story-guides/story-text.service.ts': 'scheduler',
  'src/modules/story-guides/text/text-worker-pool.ts': 'timeout',
  'src/modules/story-guides/text/text-worker.ts': 'timeout',
  'src/modules/storygraph/storygraph-auto-sync-scheduler.service.ts': 'scheduler',
  'src/modules/upload/upload-storage.service.ts': 'timeout',
};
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
    const timers: string[] = [];
    for (const file of files) {
      if (!file.endsWith('.ts') || /\.(test|spec)\.ts$/.test(file) || file.endsWith('-job-source.ts')) continue;
      const text = await readFile(file, 'utf8');
      if (DETACHED_TIMER.test(text) && !file.includes('/testing/')) timers.push(file);
      if (SCHEDULES.test(text) || TIMER_KINDS[file] === 'scheduler') scheduling.push(file);
    }
    return { sources, scheduling, timers };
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

  it('classes every detached setTimeout as scheduler, queue, debounce or timeout', async () => {
    const { timers } = await survey();
    // A file missing from the right side holds a new timer: class it, and give a scheduler a job source.
    // A file missing from the left side lost its timer: delete its entry.
    expect(timers.sort()).toEqual(Object.keys(TIMER_KINDS).sort());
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
