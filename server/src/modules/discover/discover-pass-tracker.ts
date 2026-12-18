import { Injectable, Logger } from '@nestjs/common';
import type { DiscoverRefreshStatus, DiscoverSourceKey } from '@bookorbit/types';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { DiscoverRefreshRunKind } from '../../db/schema';
import { DiscoverChallengeError, DiscoverThrottledError } from './discover-fetcher';
import { DiscoverPausedError } from './discover-pace';
import type { DiscoverRunCounts } from './discover-refresh-runs.repository';
import { DiscoverRefreshRunsService, type DiscoverPassRecord, type DiscoverRunFailure } from './discover-refresh-runs.service';

const IDLE: DiscoverRefreshStatus = {
  runId: null,
  kind: null,
  running: false,
  startedAt: null,
  finishedAt: null,
  requests: 0,
  feedsOk: 0,
  feedsFailed: 0,
  feedsPlanned: 0,
  currentSource: null,
  doneSources: [],
  errorCode: null,
  stopReason: null,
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
  /** A stop during the book checks: the run still completes, with this note on it. */
  private note: DiscoverRunFailure = null;
  private opened: Promise<void> = Promise.resolve();
  private markOpened: () => void = () => undefined;

  constructor(private readonly runs: DiscoverRefreshRunsService) {}

  /** The pass as this process counts it, for the pass's own return value; pages read the run row instead. */
  status(): DiscoverRefreshStatus {
    return { ...this.state, doneSources: [...this.state.doneSources] };
  }

  /** The newest pass as its run row says, whichever process wrote it. */
  async latest(): Promise<DiscoverRefreshStatus | null> {
    return await this.runs.latestStatus();
  }

  /** Settles once the claimed pass has its run row (or failed to open it), so a caller can read the row. */
  whenOpened(): Promise<void> {
    return this.opened;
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

  /** Takes the single pass slot at once, before anything is awaited; false when a pass already holds it. */
  claim(now: number): boolean {
    if (this.state.running) return false;
    this.state = { ...IDLE, running: true, startedAt: new Date(now).toISOString(), doneSources: [] };
    this.failure = null;
    this.note = null;
    this.opened = new Promise((resolve) => (this.markOpened = resolve));
    return true;
  }

  async open(kind: DiscoverRefreshRunKind, requestedBy: number | null): Promise<void> {
    try {
      this.state.kind = kind;
      this.record = await this.runs.begin(kind, requestedBy);
      this.state.runId = this.record.id;
    } finally {
      this.markOpened();
    }
  }

  /** The feeds the pass expects to read; only ever raised, so a late-known feed never makes the count go back. */
  plan(feeds: number): void {
    this.state.feedsPlanned = Math.max(this.state.feedsPlanned, feeds, this.state.feedsOk + this.state.feedsFailed);
  }

  /** The pass moves to a feed of `source`: the one before is done, and the page hears of it at once. */
  async enter(source: DiscoverSourceKey | null, requests: number): Promise<void> {
    if (!source || source === this.state.currentSource) return;
    this.finishSource();
    this.state.currentSource = source;
    this.state.requests = requests;
    await this.write(true);
  }

  feedOk(): void {
    this.state.feedsOk += 1;
    this.plan(0);
  }

  feedFailed(): void {
    this.state.feedsFailed += 1;
    this.plan(0);
  }

  /** The requests sent so far, written to the run at most every couple of seconds as its heartbeat; a failed write never decides the pass. */
  async report(requests: number): Promise<void> {
    this.state.requests = requests;
    await this.write(false);
  }

  private async write(now: boolean): Promise<void> {
    const runId = this.runId;
    const requests = this.state.requests;
    await this.record?.report(this.counts(), now).catch((err: unknown) => {
      this.logger.warn(
        `[discover.refresh_progress] [fail] runId=${runId} requests=${requests} errorClass=${errorClass(err)} error="${sanitizeLogValue(message(err))}" - progress not written`,
      );
    });
  }

  private finishSource(): void {
    const done = this.state.currentSource;
    if (done && !this.state.doneSources.includes(done)) this.state.doneSources = [...this.state.doneSources, done];
    this.state.currentSource = null;
  }

  /** A site stopped the pass: the run ends failed with the stop's code. */
  stopped(err: Error): void {
    this.state.stopReason = err.message;
    this.failure = { code: stopCode(err), error: err.message };
    this.state.errorCode = this.failure.code;
  }

  /** A site stopped only the book checks after the lists were read: the admin's status says so, the run still completes. */
  checksStopped(err: Error): void {
    this.state.stopReason = `book checks stopped: ${err.message}`;
    this.note = { code: 'checks_stopped', error: this.state.stopReason };
    this.state.errorCode = 'checks_stopped';
  }

  crashed(err: unknown): void {
    this.state.stopReason = `crashed: ${message(err)}`;
    this.failure = { code: 'crashed', error: message(err) };
    this.state.errorCode = 'crashed';
  }

  /** Frees the slot and ends the run; a failed write of the run's end is logged, never thrown into the pass. */
  async close(now: number, requests: number, kind: DiscoverRefreshRunKind, startedAt: number): Promise<DiscoverRefreshStatus> {
    if (!this.failure) this.finishSource();
    this.state = { ...this.state, requests, finishedAt: new Date(now).toISOString(), running: false, currentSource: null };
    if (!this.failure) this.state.feedsPlanned = this.state.feedsOk + this.state.feedsFailed;
    const record = this.record;
    this.record = null;
    await record?.end(this.failure ? 'failed' : 'completed', this.counts(), this.failure ?? this.note).catch((err: unknown) => {
      this.logger.error(
        `[discover.refresh_end] [fail] runId=${record?.id} kind=${kind} durationMs=${now - startedAt} errorClass=${errorClass(err)} error="${sanitizeLogValue(message(err))}" - run not ended`,
      );
    });
    return this.status();
  }

  private counts(): DiscoverRunCounts {
    const { requests, feedsOk, feedsFailed, feedsPlanned, currentSource, doneSources } = this.state;
    return { requests, feedsOk, feedsFailed, feedsPlanned, currentSource, doneSources: [...doneSources] };
  }
}
