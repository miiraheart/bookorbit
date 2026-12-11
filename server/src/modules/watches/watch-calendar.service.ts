import { randomBytes } from 'crypto';

import { Injectable, NotFoundException } from '@nestjs/common';
import type { CalendarFeed, UpcomingCalendar, UpcomingRelease } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { AuthService } from '../auth/auth.service';
import { SeriesFactsRepository } from '../series-catalog/series-facts.repository';
import { SeriesViewService } from '../series-catalog/series-view.service';
import { CalendarFeedRepository } from './calendar-feed.repository';
const DAY = 24 * 60 * 60_000;

/** One ICS text line, folded at 75 octets as the format asks, with its special characters escaped. */
function icsText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

function fold(line: string): string {
  const parts: string[] = [];
  let rest = line;
  while (Buffer.byteLength(rest) > 75) {
    let cut = 75;
    while (Buffer.byteLength(rest.slice(0, cut)) > 75) cut -= 1;
    parts.push(rest.slice(0, cut));
    rest = ` ${rest.slice(cut)}`;
  }
  parts.push(rest);
  return parts.join('\r\n');
}

export function toIcs(releases: UpcomingRelease[], stamp: Date): string {
  const now = stamp
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//BookOrbit//Series//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:BookOrbit releases'];
  for (const release of releases) {
    const day = release.date.replace(/-/g, '');
    const next = new Date(Date.parse(`${release.date}T00:00:00Z`) + DAY).toISOString().slice(0, 10).replace(/-/g, '');
    const format = release.mediaKind ? ` (${release.mediaKind})` : '';
    const name = `${release.seriesName ? `${release.seriesName} ${release.label ? `#${release.label}` : ''}: ` : ''}${release.title}${format}`;
    lines.push(
      'BEGIN:VEVENT',
      `UID:bookorbit-${release.volumeId ?? 'x'}-${release.mediaKind ?? 'all'}-${day}@bookorbit`,
      `DTSTAMP:${now}`,
      `DTSTART;VALUE=DATE:${day}`,
      `DTEND;VALUE=DATE:${next}`,
      fold(`SUMMARY:${icsText(name.replace(/\s+/g, ' ').trim())}`),
      'TRANSP:TRANSPARENT',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

/**
 * The upcoming calendar: every dated volume of the reader's series, the ones she follows marked,
 * and the same list as an ICS feed behind a token she can replace.
 */
@Injectable()
export class WatchCalendarService {
  now = () => new Date();

  constructor(
    private readonly tokens: CalendarFeedRepository,
    private readonly view: SeriesViewService,
    private readonly facts: SeriesFactsRepository,
    private readonly auth: AuthService,
  ) {}

  async upcoming(user: RequestUser, from?: string, to?: string): Promise<UpcomingCalendar> {
    const start = from ?? this.now().toISOString().slice(0, 10);
    const end = to ?? new Date(Date.parse(`${start}T00:00:00Z`) + 365 * DAY).toISOString().slice(0, 10);
    const [computed, follows] = await Promise.all([this.view.compute(user), this.facts.follows(user.id)]);
    const releases: UpcomingRelease[] = [];
    for (const { series, rows } of computed) {
      for (const row of rows) {
        if (row.id <= 0 || row.hidden) continue;
        const dates = new Map<string, ('ebook' | 'audiobook')[]>();
        for (const kind of ['ebook', 'audiobook'] as const) {
          const date = (kind === 'ebook' ? row.ebook : row.audiobook).releaseDate;
          if (date && date >= start && date <= end) dates.set(date, [...(dates.get(date) ?? []), kind]);
        }
        for (const [date, kinds] of dates) {
          releases.push({
            date,
            mediaKind: kinds.length === 1 ? kinds[0]! : null,
            title: row.title,
            seriesId: series.id,
            seriesName: series.name,
            label: row.label,
            volumeId: row.id,
            watchId: row.watchId ?? follows.series.get(series.id)?.watchId ?? null,
            followed: row.watchId !== null || follows.series.has(series.id),
          });
        }
      }
    }
    releases.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
    return { from: start, to: end, releases };
  }

  async feed(user: RequestUser, rotate: boolean, origin: string): Promise<CalendarFeed> {
    let token = rotate ? null : await this.tokens.tokenOf(user.id);
    if (!token) {
      token = randomBytes(24).toString('hex');
      await this.tokens.saveToken(user.id, token);
    }
    return { url: `${origin.replace(/\/$/, '')}/api/v1/calendar-feed/${token}` };
  }

  /** The feed by its token, as ICS. An unknown token answers like a missing page. */
  async ics(token: string): Promise<string> {
    if (!/^[a-f0-9]{48}$/.test(token)) throw new NotFoundException();
    const userId = await this.tokens.userOf(token);
    const user = userId !== null ? await this.auth.findActingUser(userId) : null;
    if (!user) throw new NotFoundException();
    const now = this.now();
    const from = new Date(now.getTime() - 30 * DAY).toISOString().slice(0, 10);
    return toIcs((await this.upcoming(user, from)).releases, now);
  }
}
