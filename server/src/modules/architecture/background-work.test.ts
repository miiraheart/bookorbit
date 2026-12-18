import { readdir, readFile } from 'fs/promises';
import { join, relative } from 'path';

import { JOB_TYPES, type JobType } from '@bookorbit/types';

/**
 * Fork rule: work that runs on its own (a schedule, an interval, a worker loop) shows on the Jobs
 * page, with every state it can be in. Every file that schedules work therefore names the job it
 * reports through, a job whose source lives in the same module, or is named below with the reason it has none.
 */

/** Upstream housekeeping and internals, as shipped in v3.12.0. Not ours to change; nothing is added here for fork code. */
const UPSTREAM_WITHOUT_JOB: Record<string, string> = {
  'src/modules/achievement/achievement-backfill.service.ts': 'one-off backfill (maintenance job at the next port)',
  'src/modules/ai/ai-budget.service.ts': 'budget counters',
  'src/modules/ai/ai-connection-test.service.ts': 'connection probes',
  'src/modules/ai/ai-connection.service.ts': 'startup key check',
  'src/modules/ai/ai-usage-fold.job.ts': 'usage roll-up',
  'src/modules/api-key/api-key-cleanup.job.ts': 'cleanup',
  'src/modules/app-info/app-info.service.ts': 'update check',
  'src/modules/audit/audit-cleanup.job.ts': 'cleanup',
  'src/modules/audit/audit-label-backfill.service.ts': 'one-off backfill (maintenance job at the next port)',
  'src/modules/auth/oidc/oidc-cleanup.job.ts': 'cleanup',
  'src/modules/authors/author-photo-flag-backfill.service.ts': 'one-off backfill (maintenance job at the next port)',
  'src/modules/book-dock/book-dock-finalize.service.ts': 'startup setup',
  'src/modules/book-dock/book-dock-ingest.service.ts': 'startup setup',
  'src/modules/book-dock/book-dock-processing-state.service.ts': 'startup setup',
  'src/modules/book-dock/book-dock-watcher.service.ts': 'dock folder watcher',
  'src/modules/book-duplicates/book-duplicate-resolution.service.ts': 'marks interrupted runs failed at startup',
  'src/modules/book-move/book-move.service.ts': 'marks interrupted runs failed at startup',
  'src/modules/book-request/fulfillment/request-automation.service.ts': 'hourly re-search of due requests',
  'src/modules/book-request/fulfillment/request-import.service.ts': 'startup setup',
  'src/modules/book-request/indexers/indexer-keepalive.service.ts': 'indexer keep-alive',
  'src/modules/book-request/indexers/plugins/plugin-update.service.ts': 'plugin update check',
  'src/modules/book/book-author-sort-key-backfill.service.ts': 'one-off backfill (maintenance job at the next port)',
  'src/modules/book/delivery-hash-registration.service.ts': 'hash bookkeeping',
  'src/modules/cover/cover-slot-backfill.service.ts': 'one-off backfill (maintenance job at the next port)',
  'src/modules/email/email-send-log.service.ts': 'marks interrupted sends at startup',
  'src/modules/hardcover/hardcover-auto-sync-scheduler.service.ts': 'per-user auto-sync scheduler',
  'src/modules/kobo/services/kobo-download-hash-backfill.service.ts': 'one-off backfill (maintenance job at the next port)',
  'src/modules/kobo/services/kobo-download-hash-registration.service.ts': 'hash bookkeeping',
  'src/modules/koreader/koreader-copied-stats-repair.service.ts': 'one-off backfill (maintenance job at the next port)',
  'src/modules/koreader/koreader-sync-estimate-cleanup.service.ts': 'one-off backfill (maintenance job at the next port)',
  'src/modules/library/library-scan-scheduler.service.ts': 'registers scheduled scans (each scan is a library-scan job)',
  'src/modules/metadata-cache/metadata-cache-sweeper.service.ts': 'cleanup',
  'src/modules/metadata-http-provider/metadata-http-provider.service.ts': 'provider throttle timer',
  'src/modules/metadata-preferences/metadata-preferences.service.ts': 'startup seed',
  'src/modules/notification/notification-cleanup.job.ts': 'cleanup',
  'src/modules/reading-help/reading-help.controller.ts': 'stream keep-alive',
  'src/modules/reading-help/reading-help.service.ts': 'cleanup',
  'src/modules/readwise/readwise-auto-sync-scheduler.service.ts': 'per-user auto-sync scheduler',
  'src/modules/scanner/file-watcher.service.ts': 'watcher reconcile',
  'src/modules/seed/cleanup.service.ts': 'cleanup',
  'src/modules/seed/seed.service.ts': 'startup seed',
  'src/modules/series-unit-backfill/series-unit-backfill.service.ts': 'one-off backfill (maintenance job at the next port)',
  'src/modules/story-guides/copies/story-guide-copies.service.ts': 'copy queue wake',
  'src/modules/story-guides/fixes/story-guide-fixes.service.ts': 'cleanup',
  'src/modules/story-guides/story-text.service.ts': 'text recompute at boot',
  'src/modules/upload/upload-session.service.ts': 'cleanup',
  'src/modules/user-book-status/reading-attempt-backfill.service.ts': 'one-off backfill (maintenance job at the next port)',
  'src/modules/user-statistics/user-reading-stats-timezone-backfill.service.ts': 'one-off backfill (maintenance job at the next port)',
  'src/modules/user-statistics/user-statistics-aggregation.job.ts': 'statistics roll-up',
};

/**
 * Fork work that still runs unseen. Each entry is a debt with its tracker id: give the module a job
 * source, then delete the entry and lower the ceiling. Nothing is added here.
 */
const FORK_WITHOUT_JOB_YET: Record<string, string> = {
  'src/modules/book-complete/book-completion.service.ts': 'bookorbit-fork-74i',
  'src/modules/book-complete/book-request-bulk.service.ts': 'bookorbit-fork-z7u',
  'src/modules/discover/discover-refresh.job.ts': 'bookorbit-fork-74i',
  'src/modules/read-aloud-pairs/read-along-book-states.service.ts': 'bookorbit-fork-74i',
};
const FORK_DEBT_CEILING = 4;

/** Files that schedule work for a job of their own module: workers, dispatchers, sweeps and watchdogs of that job. */
const REPORTS_THROUGH: Record<string, JobType> = {
  'src/modules/ai-jobs/ai-job-lifecycle.service.ts': 'story-guide',
  'src/modules/ai-jobs/ai-job-worker.service.ts': 'story-guide',
  'src/modules/authors/author-enrichment-orchestrator.service.ts': 'author-enrichment',
  'src/modules/book-duplicates/book-duplicates.service.ts': 'duplicate-scan',
  'src/modules/book-metadata-fetch/book-metadata-fetch-orchestrator.service.ts': 'metadata-fetch',
  'src/modules/book-request/download-clients/adapters/torbox.adapter.ts': 'request-download',
  'src/modules/book-request/fulfillment/direct-download.service.ts': 'request-download',
  'src/modules/book-request/fulfillment/download-monitor.service.ts': 'request-download',
  'src/modules/book-request/fulfillment/request-watchdog.service.ts': 'request-download',
  'src/modules/bulk-runs/bulk-run-dispatcher.service.ts': 'bulk-run',
  'src/modules/chapter-editor/chapter-job.service.ts': 'chapter-edit',
  'src/modules/chapter-health/chapter-lookup.worker.ts': 'chapter-lookup',
  'src/modules/maintenance-runs/maintenance-runner.service.ts': 'maintenance',
  'src/modules/read-aloud/read-aloud-lifecycle.service.ts': 'read-along',
  'src/modules/read-aloud/read-aloud-publisher.service.ts': 'read-along',
  'src/modules/read-aloud/read-aloud-worker.service.ts': 'read-along',
  'src/modules/scanner/scan-job-housekeeping.service.ts': 'library-scan',
  'src/modules/scanner/scanner.service.ts': 'library-scan',
  'src/modules/story-guides/sharing/story-guide-import-checks.service.ts': 'story-guide-import',
  'src/modules/storygraph/storygraph-auto-sync-scheduler.service.ts': 'storygraph-sync',
  'src/modules/storygraph/storygraph-server-block.service.ts': 'storygraph-sync',
  'src/modules/storygraph/storygraph-sync-runs.service.ts': 'storygraph-sync',
};

const SCHEDULES = /@SystemCron\(|@Cron\(|@Interval\(|@Timeout\(|\bsetInterval\(/;

/** A timer that is not an awaited delay: `new Promise((resolve) => setTimeout(resolve, ms))` is left out. */
const DETACHED_TIMER = /(?<![.\w])setTimeout\((?!\s*resolve\b)/;

/** A boot hook's body, from its opening brace to the matching closing one. */
const BOOT_HOOK = /\b(onModuleInit|onApplicationBootstrap)\s*\([^)]*\)\s*(?::\s*[^{]+)?\{/g;

function hookBody(text: string, open: number): string {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(open + 1, i);
  }
  return text.slice(open + 1);
}

/** Work started at boot: any application bootstrap hook, or a module init hook that starts work without waiting for it. */
function startsWorkAtBoot(text: string): boolean {
  for (const match of text.matchAll(BOOT_HOOK)) {
    if (match[1] === 'onApplicationBootstrap') return true;
    const body = hookBody(text, match.index + match[0].length - 1);
    // Only at the hook's own level: a `void this.` inside an event listener runs on that event, not at boot.
    let depth = 0;
    for (let i = 0; i < body.length; i++) {
      if (body[i] === '{') depth++;
      else if (body[i] === '}') depth--;
      else if (depth === 0 && body.startsWith('void this.', i)) return true;
    }
  }
  return false;
}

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
  'src/modules/maintenance-runs/maintenance-runner.service.ts': 'timeout',
  'src/modules/metadata-fetch/metadata-fetch.service.ts': 'timeout',
  'src/modules/metadata-fetch/providers/provider-utils.ts': 'timeout',
  'src/modules/metadata-http-provider/metadata-provider-directory.service.ts': 'timeout',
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
  'src/modules/storygraph/storygraph-server-block.service.ts': 'scheduler',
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
    const sourceTypes = new Set<string>();
    for (const file of sources) {
      const type = JOB_SOURCE_TYPE.exec(await readFile(file, 'utf8'))?.[1];
      if (type) sourceTypes.add(`${moduleOf(file)}:${type}`);
    }
    const scheduling: string[] = [];
    const timers: string[] = [];
    for (const file of files) {
      if (!file.endsWith('.ts') || /\.(test|spec)\.ts$/.test(file) || file.endsWith('-job-source.ts')) continue;
      const text = await readFile(file, 'utf8');
      if (DETACHED_TIMER.test(text) && !file.includes('/testing/')) timers.push(file);
      if (SCHEDULES.test(text) || TIMER_KINDS[file] === 'scheduler' || startsWorkAtBoot(text)) scheduling.push(file);
    }
    return { sources, sourceTypes, scheduling, timers };
  }

  it('names, for every file that schedules work, the job it reports through or why it has none', async () => {
    const { scheduling } = await survey();
    const named = [...Object.keys(REPORTS_THROUGH), ...Object.keys(UPSTREAM_WITHOUT_JOB), ...Object.keys(FORK_WITHOUT_JOB_YET)].sort();
    // A file missing from the right side is new unseen work: name the job it reports through, or give it one.
    // A file missing from the left side stopped scheduling, or is gone: delete its entry.
    expect(scheduling.sort()).toEqual(named);
    expect(new Set(named).size, 'a file is named in one list only').toBe(named.length);
  });

  it('reports scheduled work through a job of the same module', async () => {
    const { sourceTypes } = await survey();
    const elsewhere = Object.entries(REPORTS_THROUGH).filter(([file, type]) => !sourceTypes.has(`${moduleOf(file)}:${type}`));
    expect(elsewhere).toEqual([]);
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
