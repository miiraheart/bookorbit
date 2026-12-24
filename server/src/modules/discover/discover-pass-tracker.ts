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
  /** Sources the pass has read from so far; the pass names when each is finished, since it comes back to some. */
  private started: DiscoverSourceKey[] = [];

  constructor(private readonly runs: DiscoverRefreshRunsService) {}

  /** The pass as this process counts it, for the pass's own return value; pages read the run row instead. */
  status(): DiscoverRefreshStatus {
    return { ...this.state, doneSources: [...this.state.doneSources] };
  }

  /** The newest pass as its run row says, whichever process wrote it. */
  async latest(): Promise<DiscoverRefreshStatus | null> {
    return await this.runs.latestStatus();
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
    this.started = [];
    return true;
  }

  async open(kind: DiscoverRefreshRunKind, requestedBy: number | null): Promise<void> {
    this.state.kind = kind;
    this.record = await this.runs.begin(kind, requestedBy);
    this.state.runId = this.record.id;
  }

  /** The feeds the pass expects to read; only ever raised, so a late-known feed never makes the count go back. */
  plan(feeds: number): void {
    this.state.feedsPlanned = Math.max(this.state.feedsPlanned, feeds, this.state.feedsOk + this.state.feedsFailed);
  }

  /**
   * The pass moves to a feed of `source`, and the page hears of it at once. Leaving a source does not finish it: the
   * nightly pass reads Goodreads charts, genres and lists in more than one stretch.
   */
  async enter(source: DiscoverSourceKey | null, requests: number): Promise<void> {
    if (!source || source === this.state.currentSource) return;
    if (!this.started.includes(source)) this.started = [...this.started, source];
    this.state.currentSource = source;
    this.state.requests = requests;
    await this.write(true);
  }

  /** The pass has read the last feed of `source` it will read tonight. A source it never reached stays as it is. */
  async finish(source: DiscoverSourceKey): Promise<void> {
    if (!this.started.includes(source)) return;
    this.markDone(source);
    if (this.state.currentSource === source) this.state.currentSource = null;
    await this.write(true);
  }

  /** The feeds are over: every source read is done and none is being read while the book checks run. */
  async finishFeeds(): Promise<void> {
    for (const source of this.started) this.markDone(source);
    this.state.currentSource = null;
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

  private markDone(source: DiscoverSourceKey): void {
    if (!this.state.doneSources.includes(source)) this.state.doneSources = [...this.state.doneSources, source];
  }

  /** A site stopped the pass: the run ends failed with the stop's code. */
  stopped(err: Error): void {
    this.state.stopReason = err.message;
    this.failure = { code: stopCode(err), error: err.message };
    this.state.errorCode = this.failure.code;
  }

  crashed(err: unknown): void {
    this.state.stopReason = `crashed: ${message(err)}`;
    this.failure = { code: 'crashed', error: message(err) };
    this.state.errorCode = 'crashed';
  }

  /**
   * Ends the run, then frees the slot, so no other pass starts before this one's end is written; returns this
   * pass's own ending. A stopped or crashed pass keeps the source it was reading as where it stopped. A failed write
   * of the end is logged, never thrown into the pass.
   */
  async close(now: number, requests: number, kind: DiscoverRefreshRunKind, startedAt: number): Promise<DiscoverRefreshStatus> {
    this.state.requests = requests;
    if (!this.failure) {
      for (const source of this.started) this.markDone(source);
      this.state.currentSource = null;
      this.state.feedsPlanned = this.state.feedsOk + this.state.feedsFailed;
    }
    const ended: DiscoverRefreshStatus = {
      ...this.state,
      doneSources: [...this.state.doneSources],
      finishedAt: new Date(now).toISOString(),
      running: false,
    };
    const record = this.record;
    this.record = null;
    try {
      await record?.end(this.failure ? 'failed' : 'completed', this.counts(), this.failure);
    } catch (err) {
      this.logger.error(
        `[discover.refresh_end] [fail] runId=${record?.id} kind=${kind} durationMs=${now - startedAt} errorClass=${errorClass(err)} error="${sanitizeLogValue(message(err))}" - run not ended`,
      );
    } finally {
      this.state = ended;
    }
    return { ...ended };
  }

  private counts(): DiscoverRunCounts {
    const { requests, feedsOk, feedsFailed, feedsPlanned, currentSource, doneSources } = this.state;
    return { requests, feedsOk, feedsFailed, feedsPlanned, currentSource, doneSources: [...doneSources] };
  }
}
