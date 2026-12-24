import type { SeriesCatalogEntryView } from '@bookorbit/types';
import { describe, expect, it } from 'vitest';

import type { SeriesOwnership } from './series-ownership';
import { buildSeriesTimeline } from './series-timeline';

const TODAY = new Date('2026-12-24T12:00:00Z');

const entry = (id: number, position: string | null, extra: Partial<SeriesCatalogEntryView> = {}): SeriesCatalogEntryView => ({
  id,
  providerBookId: String(id),
  slug: `book-${id}`,
  title: `Book ${id}`,
  authors: ['Robert Jordan'],
  coverUrl: null,
  isbn13: null,
  position,
  kind: 'main',
  releaseDate: '1990-01-15',
  releasePrecision: 'day',
  ...extra,
});

const owning = (copies: Record<number, number[]>, doubts: Record<number, number[]> = {}): SeriesOwnership => ({
  copies: new Map(Object.entries(copies).map(([id, books]) => [Number(id), books.map((bookId) => ({ bookId, match: 'exact' as const }))])),
  doubts: new Map(Object.entries(doubts).map(([id, books]) => [Number(id), books])),
});

const line = (timeline: ReturnType<typeof buildSeriesTimeline>) =>
  timeline.slots.map((slot) => (slot.kind === 'extra' ? `extra ${slot.bookId}` : `${slot.kind} ${slot.entry.position ?? '-'}`));

describe('buildSeriesTimeline', () => {
  it('lists every book in series order, owned or not, with the prequel first and the reader’s other books last', () => {
    const entries = [entry(10, '10'), entry(2, '2'), entry(89, '8.9', { kind: 'novella' }), entry(5, '0', { kind: 'prequel' }), entry(1, '1')];
    const timeline = buildSeriesTimeline({ entries, ownership: owning({ 1: [100] }), extraBookIds: [200], all: false, today: TODAY });
    expect(line(timeline)).toEqual(['missing 0', 'owned 1', 'missing 2', 'missing 8.9', 'missing 10', 'extra 200']);
  });

  it('names a book that may be an entry there only, and keeps it listed while that entry is hidden', () => {
    const entries = [entry(1, '1'), entry(9, null, { kind: 'compilation', title: 'Books 1-3' })];
    const input = { entries, ownership: owning({}, { 1: [100], 9: [300] }), extraBookIds: [100, 200, 300], today: TODAY };
    expect(line(buildSeriesTimeline({ ...input, all: false }))).toEqual(['check 1', 'extra 200', 'extra 300']);
    expect(line(buildSeriesTimeline({ ...input, all: true }))).toEqual(['check 1', 'check -', 'extra 200']);
  });

  it('counts the main books that are out, a book to check being neither owned nor missing', () => {
    const entries = [
      entry(1, '1'),
      entry(2, '2'),
      entry(3, '3'),
      entry(5, '0', { kind: 'prequel' }),
      entry(4, '4', { releaseDate: null, releasePrecision: 'none' }),
    ];
    const timeline = buildSeriesTimeline({ entries, ownership: owning({ 1: [100] }, { 2: [101] }), extraBookIds: [], all: false, today: TODAY });
    expect(timeline.counts).toEqual({ total: 3, owned: 1, missing: 1, toCheck: 1, upcoming: 1, hidden: 0 });
    expect(line(timeline)).toEqual(['missing 0', 'owned 1', 'check 2', 'missing 3', 'upcoming 4']);
  });

  it('calls a book out only once the last day its date can mean has passed', () => {
    const entries = [
      entry(1, '1', { releaseDate: '2026-01-01', releasePrecision: 'year' }),
      entry(2, '2', { releaseDate: '2026-12-01', releasePrecision: 'month' }),
      entry(3, '3', { releaseDate: '2026-12-24' }),
    ];
    expect(line(buildSeriesTimeline({ entries, ownership: owning({}), extraBookIds: [], all: false, today: TODAY }))).toEqual([
      'upcoming 1',
      'upcoming 2',
      'missing 3',
    ]);
  });

  it('still counts a book not out yet as coming when a copy may be it', () => {
    const entries = [entry(1, '1', { releaseDate: '2030-05-02' })];
    const timeline = buildSeriesTimeline({ entries, ownership: owning({}, { 1: [100] }), extraBookIds: [], all: false, today: TODAY });
    expect(timeline.counts).toMatchObject({ total: 0, toCheck: 0, upcoming: 1 });
  });

  it('shows an owned book as owned even before its date', () => {
    const entries = [entry(1, '1', { releaseDate: '2030-05-02' })];
    const timeline = buildSeriesTimeline({ entries, ownership: owning({ 1: [100] }), extraBookIds: [], all: false, today: TODAY });
    expect(line(timeline)).toEqual(['owned 1']);
    expect(timeline.counts).toMatchObject({ total: 0, owned: 0, upcoming: 0 });
  });

  it('keeps box sets, other editions and unnumbered records out unless owned or asked for', () => {
    const entries = [
      entry(1, '1'),
      entry(50, '1', { kind: 'compilation' }),
      entry(51, '5', { kind: 'compilation' }),
      entry(52, null, { kind: 'companion' }),
      entry(53, '1.5', { kind: 'edition' }),
    ];
    const input = { entries, ownership: owning({ 51: [300] }), extraBookIds: [], today: TODAY };
    const short = buildSeriesTimeline({ ...input, all: false });
    expect(short.slots.map((slot) => slot.kind !== 'extra' && slot.entry.id)).toEqual([1, 51]);
    expect(short.counts.hidden).toBe(3);
    expect(buildSeriesTimeline({ ...input, all: true }).slots.map((slot) => slot.kind !== 'extra' && slot.entry.id)).toEqual([1, 53, 52, 50, 51]);
  });
});
