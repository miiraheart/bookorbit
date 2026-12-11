import type { SeriesVolumeRow } from '@bookorbit/types';

import { digestMessage, isoWeek, localDayAndHour } from './series-nudges.service';
import { toIcs } from './watch-calendar.service';
import { missingFormats, volumesToWatch } from './watch-follow.service';
import { betterRank, dateChanged, judgeReleases, nextSearchAt, ownedBelowWish, patienceCutoff, stateFromDate, upgradeFor } from './watch-steps';

const NOW = new Date('2026-12-11T12:00:00Z');

describe('watch steps', () => {
  it('reads the state a date gives', () => {
    expect(stateFromDate(null, '2026-12-11')).toBe('announced');
    expect(stateFromDate('2027-01-01', '2026-12-11')).toBe('dated');
    expect(stateFromDate('2026-12-11', '2026-12-11')).toBe('released');
  });

  it('calls a first date, or a move of more than a day, news', () => {
    expect(dateChanged(null, '2027-01-01')).toBe(true);
    expect(dateChanged('2027-01-01', '2027-01-02')).toBe(false);
    expect(dateChanged('2027-01-01', '2027-01-05')).toBe(true);
    expect(dateChanged('2027-01-01', null)).toBe(false);
  });

  it('looks two days early for a dated book, then backs off with age', () => {
    expect(nextSearchAt('2027-01-10', NOW).toISOString()).toBe('2027-01-08T00:00:00.000Z');
    expect(nextSearchAt('2026-12-05', NOW).getTime() - NOW.getTime()).toBe(6 * 3600_000);
    expect(nextSearchAt('2026-11-01', NOW).getTime() - NOW.getTime()).toBe(24 * 3600_000);
    expect(nextSearchAt('2026-01-01', NOW).getTime() - NOW.getTime()).toBe(7 * 24 * 3600_000);
  });

  it('judges releases against the bar and the wish', () => {
    const releases = [
      { key: 'a', title: 'mp3', tier: 1, score: 90 },
      { key: 'b', title: 'm4b', tier: 0, score: 85 },
      { key: 'c', title: 'other book', tier: 0, score: 40 },
      { key: 'd', title: 'untiered', tier: null, score: 95 },
    ];
    expect(judgeReleases(releases, 0, 80, 2)).toMatchObject({ wish: { key: 'b' }, below: { key: 'a' } });
    expect(judgeReleases(releases.slice(0, 1), 0, 80, 2)).toMatchObject({ wish: null, below: { key: 'a' } });
    expect(judgeReleases(releases.slice(0, 1), null, 80, 2).wish?.key).toBe('a');
    expect(judgeReleases([releases[3]!], 0, 80, 0).wish?.key).toBe('d');
    expect(judgeReleases([releases[2]!], 0, 80, 2).matching).toEqual([]);
  });
});

function row(id: number, ebook: string, audiobook: string, kind = 'main'): SeriesVolumeRow {
  const chip = (state: string) =>
    ({ state, bookId: null, requestId: null, requestStatus: null, releaseDate: null, coveredBy: null }) as SeriesVolumeRow['ebook'];
  return { id, kind, hidden: false, ebook: chip(ebook), audiobook: chip(audiobook) } as SeriesVolumeRow;
}

describe('series follow', () => {
  const rows = [
    row(1, 'owned', 'out'),
    row(2, 'out', 'out'),
    row(3, 'dated', 'announced'),
    row(4, 'owned', 'owned'),
    row(5, 'out', 'out', 'omnibus'),
    row(-1, 'dated', 'dated'),
  ];

  it('watches only what is still to come, or every missing volume when asked', () => {
    expect(volumesToWatch(rows, ['ebook'], false).map((entry) => entry.id)).toEqual([3]);
    expect(volumesToWatch(rows, ['ebook'], true).map((entry) => entry.id)).toEqual([2, 3]);
    expect(volumesToWatch(rows, ['audiobook'], true).map((entry) => entry.id)).toEqual([1, 2, 3]);
  });

  it('tracks only the formats not on the shelf', () => {
    expect(missingFormats(rows[0]!, ['ebook', 'audiobook'])).toEqual(['audiobook']);
  });
});

describe('calendar and digest', () => {
  it('writes an all-day ICS event per release', () => {
    const ics = toIcs(
      [
        {
          date: '2027-03-12',
          mediaKind: 'audiobook',
          title: 'Red God',
          seriesId: 1,
          seriesName: 'Red Rising',
          label: '7',
          volumeId: 9,
          watchId: null,
          followed: true,
        },
      ],
      NOW,
    );
    expect(ics).toContain('DTSTART;VALUE=DATE:20270312\r\n');
    expect(ics).toContain('DTEND;VALUE=DATE:20270313\r\n');
    expect(ics).toContain('SUMMARY:Red Rising #7: Red God (audiobook)\r\n');
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
  });

  it('names the ISO week, across a year end', () => {
    expect(isoWeek(new Date('2026-12-13T09:00:00Z'))).toBe('2026-W50');
    expect(isoWeek(new Date('2027-01-03T09:00:00Z'))).toBe('2026-W53');
  });

  it('reads the weekday and hour in the server time zone', () => {
    expect(localDayAndHour(new Date('2026-12-13T09:30:00Z'), 'UTC')).toEqual({ day: 0, hour: 9 });
    expect(localDayAndHour(new Date('2026-12-13T09:30:00Z'), 'Europe/Paris')).toEqual({ day: 0, hour: 10 });
    expect(localDayAndHour(new Date('2026-12-12T23:30:00Z'), 'Europe/Paris')).toEqual({ day: 0, hour: 0 });
  });

  it('sends a digest only when something is in it', () => {
    expect(digestMessage({ stalled: [], upNextMissing: [], newInUnfollowed: [] })).toBeNull();
    expect(digestMessage({ stalled: ['Saga'], upNextMissing: ['Dune #3'], newInUnfollowed: [] })).toBe(
      'Waiting on your shelf: Saga\nNext book not owned: Dune #3',
    );
  });

  it('says a copy on the shelf is below the wish only with a profile and a cutoff', () => {
    expect(ownedBelowWish(3, 1, 4)).toBe(true);
    expect(ownedBelowWish(null, 1, 4)).toBe(true);
    expect(ownedBelowWish(1, 1, 4)).toBe(false);
    expect(ownedBelowWish(3, null, 4)).toBe(false);
    expect(ownedBelowWish(null, 1, 0)).toBe(false);
  });

  it('picks the best release that beats the copy on the shelf', () => {
    const releases = [
      { key: 'a', title: 'A', tier: 3, score: 90 },
      { key: 'b', title: 'B', tier: 1, score: 40 },
      { key: 'c', title: 'C', tier: 2, score: 80 },
      { key: 'd', title: 'D', tier: null, score: 99 },
    ];
    expect(upgradeFor(releases, 3, 50)?.key).toBe('c');
    expect(upgradeFor(releases, 2, 50)).toBeNull();
    expect(upgradeFor(releases, null, 30)?.key).toBe('b');
    expect(betterRank(null, 2)).toBe(false);
    expect(betterRank(2, null)).toBe(true);
  });

  it('moves the cutoff down one tier for each stretch of patience', () => {
    const base = { patienceDays: 30, releaseDate: '2026-01-01', cutoffTier: 1, steps: 0, profileTiers: 4 };
    expect(patienceCutoff({ ...base, today: '2026-01-30' })).toBeNull();
    expect(patienceCutoff({ ...base, today: '2026-01-31' })).toBe(2);
    expect(patienceCutoff({ ...base, cutoffTier: 2, steps: 1, today: '2026-02-20' })).toBeNull();
    expect(patienceCutoff({ ...base, cutoffTier: 2, steps: 1, today: '2026-03-02' })).toBe(3);
    expect(patienceCutoff({ ...base, cutoffTier: 3, steps: 2, today: '2027-01-01' })).toBeNull();
    expect(patienceCutoff({ ...base, patienceDays: null, today: '2027-01-01' })).toBeNull();
  });
});
