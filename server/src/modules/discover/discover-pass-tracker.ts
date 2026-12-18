import { Injectable, Logger } from '@nestjs/common';
import type { DiscoverRefreshStatus, DiscoverSourceKey } from '@bookorbit/types';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { DiscoverRefreshRunKind } from '../../db/schema';
import { DiscoverChallengeError, DiscoverThrottledError } from './discover-fetcher';
import { DiscoverPausedError } from './discover-pace';
import type { DiscoverRunCounts } from './discover-refresh-runs.repository';
import { DiscoverRefreshRunsService, type DiscoverPassRecord, type DiscoverRunFailure } from './discover-refresh-runs.service';

const IDLE: DiscoverRefreshStatus = {
  running: false,
  startedAt: null,
  finishedAt: null,
  requests: 0,
  feedsOk: 0,
  feedsFailed: 0,
  stopReason: null,
  source: null,
  feedsPlanned: 0,
  currentSource: null,
  doneSources: [],
};

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function errorClass(err: unknown): string {
  return err instanceof Error ? err.constructor.name : 'Error';
}

/** The code a stopped pass's run ends with, which the Jobs page words. */
function stopCode(err: Error): string {
  if (err instanceof DiscoverChallengeError) return 'challenge';
  if (err instanceof DiscoverThrottledError) return 'throttled';
  if (err instanceof DiscoverPausedError) return 'paused';
  return 'cap';
}

/**
 * The bookkeeping of the one Discover pass that may run at a time: the status the admin button polls, and the run row
 * the Jobs page reads. The pass claims the slot, counts its feeds, and closes it completed or failed; a stop keeps
 * its code, a crash ends failed `crashed`, never as a finished refresh.
 */
@Injectable()
export class DiscoverPassTracker {
  private readonly logger = new Logger(DiscoverPassTracker.name);
  private state: DiscoverRefreshStatus = { ...IDLE };
  private record: DiscoverPassRecord | null = null;
  private failure: DiscoverRunFailure = null;

  constructor(private readonly runs: DiscoverRefreshRunsService) {}

  status(): DiscoverRefreshStatus {
    return { ...this.state, doneSources: [...this.state.doneSources] };
  }

  get running(): boolean {
    return this.state.running;
  }

  get runId(): number | null {
    return this.record?.id ?? null;
  }

  /** The code the pass will end with when a site stopped it, or none. */
  get stopCode(): string {
    return this.failure?.code ?? 'none';
  }

  /** Takes the single pass slot at once, before anything is awaited; false when a pass already holds it. `source` names a one-source run. */
  claim(now: number, source: DiscoverSourceKey | null = null): boolean {
    if (this.state.running) return false;
    this.state = { ...IDLE, running: true, startedAt: new Date(now).toISOString(), source, doneSources: [] };
    this.failure = null;
    return true;
  }

  async open(kind: DiscoverRefreshRunKind, requestedBy: number | null): Promise<void> {
    this.record = await this.runs.begin(kind, requestedBy, this.state.source);
  }

  /** The feeds this pass expects to read, from the feeds read before. */
  planned(feeds: number): void {
    this.state.feedsPlanned = feeds;
  }

  /** The source a feed belongs to becomes the one being read; the one before it is done. */
  reading(source: DiscoverSourceKey | null): void {
    if (!source || source === this.state.currentSource) return;
    this.finishSource();
    this.state.currentSource = source;
  }

  finishSource(): void {
    const done = this.state.currentSource;
    if (done && !this.state.doneSources.includes(done)) this.state.doneSources = [...this.state.doneSources, done];
    this.state.currentSource = null;
  }

  feedOk(): void {
    this.state.feedsOk += 1;
  }

  feedFailed(): void {
    this.state.feedsFailed += 1;
  }

  /** The requests sent so far, written to the run at most every couple of seconds as its heartbeat; a failed write never decides the pass. */
  async report(requests: number): Promise<void> {
    this.state.requests = requests;
    const runId = this.runId;
    await this.record?.report(this.counts()).catch((err: unknown) => {
      this.logger.warn(
        `[discover.refresh_progress] [fail] runId=${runId} requests=${requests} errorClass=${errorClass(err)} error="${sanitizeLogValue(message(err))}" - progress not written`,
      );
    });
  }

  /** A site stopped the pass: the run ends failed with the stop's code. */
  stopped(err: Error): void {
    this.state.stopReason = err.message;
    this.failure = { code: stopCode(err), error: err.message };
  }

  /** A site stopped only the book checks after the lists were read: the admin's status says so, the run still completes. */
  checksStopped(err: Error): void {
    this.state.stopReason = `book checks stopped: ${err.message}`;
  }

  crashed(err: unknown): void {
    this.state.stopReason = `crashed: ${message(err)}`;
    this.failure = { code: 'crashed', error: message(err) };
  }

  /** Frees the slot and ends the run; a failed write of the run's end is logged, never thrown into the pass. */
  async close(now: number, requests: number, kind: DiscoverRefreshRunKind, startedAt: number): Promise<DiscoverRefreshStatus> {
    this.state = { ...this.state, requests, finishedAt: new Date(now).toISOString(), running: false };
    const record = this.record;
    this.record = null;
    await record?.end(this.failure ? 'failed' : 'completed', this.counts(), this.failure).catch((err: unknown) => {
      this.logger.error(
        `[discover.refresh_end] [fail] runId=${record?.id} kind=${kind} durationMs=${now - startedAt} errorClass=${errorClass(err)} error="${sanitizeLogValue(message(err))}" - run not ended`,
      );
    });
    return this.status();
  }

  private counts(): DiscoverRunCounts {
    return { requests: this.state.requests, feedsOk: this.state.feedsOk, feedsFailed: this.state.feedsFailed };
  }
}
