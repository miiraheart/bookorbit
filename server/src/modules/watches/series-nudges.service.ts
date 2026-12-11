import { Injectable, Logger } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import { NotificationType, type SeriesFollowPromptItem } from '@bookorbit/types';

import { SystemCron } from '../../common/decorators/system-cron.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { SYSTEM_TIME_ZONE } from '../../common/utils/timezone.utils';
import { AuthService } from '../auth/auth.service';
import { NotificationService } from '../notification/notification.service';
import { SeriesFactsRepository } from '../series-catalog/series-facts.repository';
import { countsTowardComplete } from '../series-catalog/series-state';
import { SeriesSettingsRepository } from '../series-catalog/series-settings.repository';
import { SeriesViewService } from '../series-catalog/series-view.service';
import { SeriesNudgesRepository } from './series-nudges.repository';
import { WatchesRepository } from './watches.repository';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** ISO year and week, so the digest goes once a week whatever day it runs. */
export function isoWeek(date: Date): string {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const weekday = day.getUTCDay() || 7;
  day.setUTCDate(day.getUTCDate() + 4 - weekday);
  const yearStart = new Date(Date.UTC(day.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((day.getTime() - yearStart.getTime()) / DAY + 1) / 7);
  return `${day.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/**
 * One finished book per reader and series: the one finished last. More than two finished in the
 * same window is a bulk change (a read backfill, "mark read up to here"), not reading, and asks nothing.
 */
export function finishedOnePerSeries<T extends { userId: number; seriesId: number; bookId: number }>(rows: T[]): T[] {
  const groups = new Map<string, T[]>();
  for (const row of rows) groups.set(`${row.userId}:${row.seriesId}`, [...(groups.get(`${row.userId}:${row.seriesId}`) ?? []), row]);
  return [...groups.values()].filter((group) => group.length <= 2).map((group) => group[group.length - 1]!);
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** The weekday (0 is Sunday) and hour of a moment in a time zone. */
export function localDayAndHour(date: Date, timeZone: string): { day: number; hour: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  const weekday = parts.find((part) => part.type === 'weekday')?.value ?? 'Sun';
  return { day: WEEKDAYS.indexOf(weekday), hour: Number(parts.find((part) => part.type === 'hour')?.value ?? 0) };
}

export interface DigestContent {
  stalled: string[];
  upNextMissing: string[];
  newInUnfollowed: string[];
}

export function digestMessage(content: DigestContent): string | null {
  const parts: string[] = [];
  if (content.stalled.length) parts.push(`Waiting on your shelf: ${content.stalled.slice(0, 5).join(', ')}`);
  if (content.upNextMissing.length) parts.push(`Next book not owned: ${content.upNextMissing.slice(0, 5).join(', ')}`);
  if (content.newInUnfollowed.length) parts.push(`New books: ${content.newInUnfollowed.slice(0, 5).join(', ')}`);
  return parts.length ? parts.join('\n') : null;
}

/**
 * The gentle side of Follow: "Follow this series?" when she finishes a book of a series she does
 * not follow and more books remain (asked each time, never followed for her), and the Sunday
 * digest of series that stalled, next books she does not own, and new books in series she has but
 * does not follow.
 */
@Injectable()
export class SeriesNudgesService {
  private readonly logger = new Logger(SeriesNudgesService.name);
  now = () => new Date();

  constructor(
    private readonly repository: SeriesNudgesRepository,
    private readonly watches: WatchesRepository,
    private readonly view: SeriesViewService,
    private readonly facts: SeriesFactsRepository,
    private readonly auth: AuthService,
    private readonly notifications: NotificationService,
    private readonly settings: SeriesSettingsRepository,
  ) {}

  @SystemCron(CronExpression.EVERY_HOUR)
  async promptPass(): Promise<void> {
    try {
      await this.askAfterFinishing(new Date(this.now().getTime() - 2 * HOUR));
    } catch (error) {
      this.logger.warn(
        `[series_nudges.prompt] [fail] error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - follow prompts skipped`,
      );
    }
  }

  /** Each hour: the readers whose digest day and hour (server time) it is now get their weekly digest. */
  @SystemCron(CronExpression.EVERY_HOUR)
  async digestPass(): Promise<void> {
    const now = this.now();
    const local = localDayAndHour(now, SYSTEM_TIME_ZONE);
    const userIds = await this.repository.activeUserIds();
    const settings = await this.settings.getMany(userIds);
    for (const userId of userIds) {
      const mine = settings.get(userId)!;
      if (!mine.digestEnabled || mine.digestDay !== local.day || mine.digestHour !== local.hour) continue;
      try {
        await this.digestFor(userId);
      } catch (error) {
        this.logger.warn(
          `[series_nudges.digest] [fail] userId=${userId} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - digest skipped`,
        );
      }
    }
  }

  async askAfterFinishing(since: Date): Promise<number> {
    let asked = 0;
    const users = new Map<number, RequestUser | null>();
    for (const finished of finishedOnePerSeries(await this.repository.finishedSince(since))) {
      if (!users.has(finished.userId)) users.set(finished.userId, await this.auth.findActingUser(finished.userId));
      const user = users.get(finished.userId);
      if (!user) continue;
      const follows = await this.facts.follows(user.id);
      if (follows.series.has(finished.seriesId)) continue;
      if (await this.repository.hasOpenPrompt(user.id, finished.seriesId)) continue;
      const timeline = await this.view.timeline(finished.seriesId, user).catch(() => null);
      if (!timeline) continue;
      const remaining = timeline.volumes.filter((row) => countsTowardComplete(row) && row.read !== 'read').length;
      if (remaining === 0) continue;
      if (!(await this.repository.ask(user.id, finished.seriesId, finished.bookId))) continue;
      asked += 1;
      const book = timeline.volumes.find((row) => row.bookIds.includes(finished.bookId));
      await this.notifications.notify({
        type: NotificationType.SeriesFollowPrompt,
        title: `Follow ${timeline.name}?`,
        message: `${book ? `You finished ${book.title}. ` : ''}${remaining === 1 ? '1 more book' : `${remaining} more books`} in the series. Follow it to hear when the next one is out.`,
        actionUrl: `/series/${finished.seriesId}?follow=1`,
        meta: { seriesId: finished.seriesId, bookId: finished.bookId, remaining },
        scope: { kind: 'user', userId: user.id },
      });
    }
    return asked;
  }

  async digestFor(userId: number): Promise<boolean> {
    const user = await this.auth.findActingUser(userId);
    if (!user) return false;
    const week = isoWeek(this.now());
    const mine = await this.view.mySeries(user);
    const newVolumes = await this.repository.newVolumes(new Date(this.now().getTime() - 7 * DAY));
    const content: DigestContent = {
      stalled: mine.rows.filter((row) => row.bucket === 'stalled').map((row) => row.name),
      upNextMissing: mine.rows
        .filter((row) => row.bucket === 'upNextMissing')
        .map((row) => (row.next ? `${row.name} #${row.next.label ?? '?'}` : row.name)),
      newInUnfollowed: mine.rows
        .filter((row) => !row.followed && newVolumes.has(row.seriesId))
        .flatMap((row) => newVolumes.get(row.seriesId)!.map((volume) => `${row.name}${volume.label ? ` #${volume.label}` : ''} ${volume.title}`)),
    };
    const message = digestMessage(content);
    if (!message) return false;
    const fresh = await this.watches.recordEvent({
      userId,
      kind: NotificationType.SeriesDigest,
      dedupeKey: `digest:${userId}:${week}`,
      payload: { ...content },
    });
    if (!fresh) return false;
    await this.notifications.notify({
      type: NotificationType.SeriesDigest,
      title: 'Your series this week',
      message,
      actionUrl: '/my-series',
      meta: { week, stalled: content.stalled.length, upNextMissing: content.upNextMissing.length, newBooks: content.newInUnfollowed.length },
      scope: { kind: 'user', userId },
    });
    return true;
  }

  async prompts(user: RequestUser): Promise<SeriesFollowPromptItem[]> {
    const rows = await this.repository.open(user.id);
    const out: SeriesFollowPromptItem[] = [];
    for (const row of rows) {
      const timeline = await this.view.timeline(row.seriesId, user).catch(() => null);
      const remaining = timeline ? timeline.volumes.filter((volume) => countsTowardComplete(volume) && volume.read !== 'read').length : 0;
      out.push({ ...row, createdAt: row.createdAt.toISOString(), remaining });
    }
    return out;
  }

  async decline(promptId: number, user: RequestUser): Promise<void> {
    await this.repository.answer(user.id, [promptId], 'declined');
  }

  async followed(seriesId: number, user: RequestUser): Promise<void> {
    await this.repository.answer(user.id, 'series', 'followed', seriesId);
  }
}
