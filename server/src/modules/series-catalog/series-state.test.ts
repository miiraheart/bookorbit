import type { SeriesVolumeRow } from '@bookorbit/types';

import { bucketOf } from './series-buckets';
import type { VolumeRow } from './series-catalog.repository';
import { buildVolumeRows, nextToRead, orderRows, progressOf, skippedOptional, type SeriesStateInput } from './series-state';

function volume(id: number, position: number | null, extra: Partial<VolumeRow> = {}): VolumeRow {
  return {
    id,
    seriesId: 1,
    position,
    label: position === null ? null : String(position),
    kind: position === null ? 'companion' : Number.isInteger(position) ? 'main' : 'novella',
    coversFrom: null,
    coversTo: null,
    title: `Volume ${id}`,
    coverUrl: null,
    releaseDate: '2020-01-01',
    audioReleaseDate: null,
    hardcoverBookId: id,
    hardcoverSlug: null,
    asin: null,
    isbn13: null,
    goodreadsId: null,
    narrators: [],
    source: 'hardcover',
    pinned: false,
    hidden: false,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...extra,
  };
}

function input(extra: Partial<SeriesStateInput>): SeriesStateInput {
  return {
    seriesName: 'Saga',
    volumes: [],
    links: new Map(),
    books: new Map(),
    requests: [],
    shelf: [],
    pairs: new Map(),
    watches: new Map(),
    markedRead: new Set(),
    today: '2026-12-11',
    totalOverride: null,
    ...extra,
  };
}

describe('series volume state', () => {
  it('shows each format separately: owned, requested, downloading, followed, out, dated, announced', () => {
    const rows = buildVolumeRows(
      input({
        volumes: [
          volume(1, 1),
          volume(2, 2, { title: 'Golden Son' }),
          volume(3, 3, { title: 'Morning Star' }),
          volume(4, 4),
          volume(5, 5, { releaseDate: '2027-03-12', audioReleaseDate: '2027-04-01' }),
          volume(6, 6, { releaseDate: null }),
        ],
        links: new Map([[1, [10, 11]]]),
        books: new Map([
          [10, { formats: ['epub'], status: 'read', activityAt: null }],
          [11, { formats: ['m4b'], status: null, activityAt: null }],
        ]),
        requests: [
          { id: 50, title: 'Golden Son', mediaKind: 'ebook', status: 'downloading', seriesName: null, seriesIndex: null },
          { id: 51, title: 'Saga book', mediaKind: 'audiobook', status: 'pending', seriesName: 'Saga', seriesIndex: 2 },
        ],
        watches: new Map([[3, { watchId: 9, formats: ['audiobook'] }]]),
      }),
    );
    expect(rows.map((row) => [row.id, row.read, row.ebook.state, row.audiobook.state])).toEqual([
      [1, 'read', 'owned', 'owned'],
      [2, 'unread', 'downloading', 'requested'],
      [3, 'unread', 'out', 'watching'],
      [4, 'unread', 'out', 'out'],
      [5, 'unread', 'dated', 'dated'],
      [6, 'unread', 'announced', 'announced'],
    ]);
    expect(rows[4]!.audiobook.releaseDate).toBe('2027-04-01');
    expect(rows[2]!.watchId).toBe(9);
  });

  it('counts a volume without a date as out when a later one is already out', () => {
    const rows = buildVolumeRows(input({ volumes: [volume(1, 1, { releaseDate: null }), volume(2, 2)] }));
    expect(rows[0]!.ebook.state).toBe('out');
  });

  it('marks the volumes an owned omnibus holds as covered', () => {
    const rows = buildVolumeRows(
      input({
        volumes: [volume(1, 1), volume(2, 2), volume(3, 3), volume(9, 1, { kind: 'omnibus', label: '1-2', coversFrom: 1, coversTo: 2 })],
        links: new Map([[9, [90]]]),
        books: new Map([[90, { formats: ['epub'], status: null, activityAt: null }]]),
      }),
    );
    expect(rows.slice(0, 3).map((row) => [row.ebook.state, row.ebook.coveredBy])).toEqual([
      ['covered', '1-2'],
      ['covered', '1-2'],
      ['out', null],
    ]);
  });

  it('takes read state from BookOrbit, then a volume marked read, then the Goodreads shelf', () => {
    const rows = buildVolumeRows(
      input({
        volumes: [volume(1, 1), volume(2, 2), volume(3, 3, { goodreadsId: 'g3' }), volume(4, 4, { title: 'Iron Gold' })],
        links: new Map([[1, [10]]]),
        books: new Map([[10, { formats: ['epub'], status: 'reading', activityAt: null }]]),
        markedRead: new Set([2]),
        shelf: [
          { title: 'x', goodreadsId: 'g3', isbn13: null, shelves: ['read'] },
          { title: 'Iron Gold', goodreadsId: null, isbn13: null, shelves: ['currently-reading'] },
        ],
      }),
    );
    expect(rows.map((row) => [row.read, row.readSource])).toEqual([
      ['reading', 'bookorbit'],
      ['read', 'bookorbit'],
      ['read', 'goodreads'],
      ['reading', 'goodreads'],
    ]);
  });

  it('says read-along when both formats are owned and paired, or in one book', () => {
    const rows = buildVolumeRows(
      input({
        volumes: [volume(1, 1), volume(2, 2)],
        links: new Map([
          [1, [10, 11]],
          [2, [20]],
        ]),
        books: new Map([
          [10, { formats: ['epub'], status: null, activityAt: null }],
          [11, { formats: ['m4b'], status: null, activityAt: null }],
          [20, { formats: ['epub', 'mp3'], status: null, activityAt: null }],
        ]),
        pairs: new Map([[11, 10]]),
      }),
    );
    expect(rows.map((row) => row.readAlong)).toEqual([true, true]);
  });

  it('counts novellas toward complete but not omnibuses, companions or hidden volumes', () => {
    const rows = buildVolumeRows(
      input({
        volumes: [
          volume(1, 1),
          volume(2, 1.5),
          volume(3, null),
          volume(4, 2, { hidden: true }),
          volume(5, 1, { kind: 'omnibus', coversFrom: 1, coversTo: 2 }),
        ],
      }),
    );
    expect(progressOf(rows, null).total).toBe(2);
    expect(progressOf(rows, 7).total).toBe(7);
    expect(nextToRead(rows)?.id).toBe(1);
  });

  it('never offers a prequel as next once she reads or owns a later main volume', () => {
    const chip = (state: string) => ({ state, bookId: null, requestId: null, requestStatus: null, releaseDate: null, coveredBy: null });
    const row = (id: number, position: number, read: string, owned = false) =>
      ({ id, position, kind: 'main', hidden: false, read, ebook: chip(owned ? 'owned' : 'out'), audiobook: chip('out') }) as never;
    expect(nextToRead([row(0, 0, 'unread'), row(1, 1, 'read'), row(2, 2, 'reading'), row(3, 3, 'unread')])).toMatchObject({ id: 2 });
    expect(nextToRead([row(0, 0, 'unread'), row(1, 1, 'unread'), row(2, 2, 'unread', true)])).toMatchObject({ id: 1 });
    expect(nextToRead([row(0, 0, 'unread'), row(1, 1, 'unread')])).toMatchObject({ id: 0 });
    expect(nextToRead([row(0, 0, 'unread'), row(1, 1, 'read'), row(2, 2, 'unread'), row(3, 3, 'read')])).toMatchObject({ id: 2 });
    expect(nextToRead([row(0, 0, 'unread'), row(1, 1, 'read')])).toBeNull();
  });

  it('passes skipped and unowned novellas for her next main volume, as in A Court of Thorns and Roses', () => {
    const chip = (state: string) => ({ state, bookId: null, requestId: null, requestStatus: null, releaseDate: null, coveredBy: null });
    const vol = (id: number, position: number, kind: string, read: string, owned = false) =>
      ({ id, position, kind, hidden: false, read, ebook: chip(owned ? 'owned' : 'out'), audiobook: chip('out') }) as never;
    const acotar = [
      vol(1, 1, 'main', 'read', true),
      vol(2, 2, 'main', 'read', true),
      vol(21, 2.1, 'novella', 'unread', true),
      vol(3, 3, 'main', 'read', true),
      vol(4, 4, 'main', 'read', true),
      vol(5, 5, 'main', 'read', true),
      vol(51, 5.1, 'novella', 'unread'),
      vol(52, 5.2, 'novella', 'unread'),
      vol(6, 6, 'main', 'unread'),
      vol(7, 7, 'main', 'unread'),
    ];
    expect(nextToRead(acotar)).toMatchObject({ id: 6 });
    expect([...skippedOptional(acotar)]).toEqual([21]);
    expect(progressOf(acotar as never, null).total).toBe(10);
    expect(nextToRead([vol(1, 1, 'main', 'read'), vol(15, 1.5, 'novella', 'unread', true), vol(2, 2, 'main', 'unread')])).toMatchObject({ id: 15 });
  });

  it('orders by publication date with undated volumes last, or by a saved order', () => {
    const rows = buildVolumeRows(
      input({
        volumes: [volume(1, 1, { releaseDate: '2021-01-01' }), volume(2, 2, { releaseDate: '2019-01-01' }), volume(3, 3, { releaseDate: null })],
      }),
    );
    expect(orderRows(rows, 'publication').map((row) => row.id)).toEqual([2, 1, 3]);
    expect(orderRows(rows, [3, 1]).map((row) => row.id)).toEqual([3, 1, 2]);
  });
});

describe('title matching for read state and requests', () => {
  it('reads a Goodreads title with its series tag as that book, and never as another one', () => {
    const rows = buildVolumeRows(
      input({
        volumes: [volume(1, 1, { title: 'Red Rising' }), volume(2, 2, { title: 'Golden Son' })],
        shelf: [{ title: 'Golden Son (Red Rising Saga, #2)', goodreadsId: null, isbn13: null, shelves: ['read'] }],
        requests: [{ id: 7, title: 'Red Rising Collector Box', mediaKind: 'ebook', status: 'pending', seriesName: null, seriesIndex: null }],
      }),
    );
    expect(rows.map((row) => [row.title, row.read, row.ebook.state])).toEqual([
      ['Red Rising', 'unread', 'out'],
      ['Golden Son', 'read', 'out'],
    ]);
  });
});

describe('My series buckets', () => {
  const now = new Date('2026-12-11T00:00:00Z');
  function rows(states: [string, string, string][]): SeriesVolumeRow[] {
    return buildVolumeRows(
      input({
        volumes: states.map(([, , date], index) => volume(index + 1, index + 1, { releaseDate: date || null })),
        links: new Map(states.flatMap(([owned], index) => (owned === 'owned' ? [[index + 1, [100 + index]]] : []))),
        books: new Map(
          states.flatMap(([owned, read], index) => (owned === 'owned' ? [[100 + index, { formats: ['epub'], status: read, activityAt: null }]] : [])),
        ),
        markedRead: new Set(states.flatMap(([owned, read], index) => (owned !== 'owned' && read === 'read' ? [index + 1] : []))),
      }),
    );
  }
  function bucket(list: SeriesVolumeRow[], lastActivityAt: Date | null, isCompleted: boolean | null = null) {
    return bucketOf({ rows: list, progress: progressOf(list, null), next: nextToRead(list), isCompleted, lastActivityAt, now, stalledDays: 183 });
  }
  const recent = new Date('2026-12-01T00:00:00Z');
  const old = new Date('2026-01-01T00:00:00Z');

  it('sorts each series into one bucket', () => {
    expect(
      bucket(
        rows([
          ['owned', 'read', '2020-01-01'],
          ['owned', 'unread', '2021-01-01'],
        ]),
        recent,
      ),
    ).toBe('upNextOwned');
    expect(
      bucket(
        rows([
          ['owned', 'read', '2020-01-01'],
          ['none', 'unread', '2021-01-01'],
        ]),
        recent,
      ),
    ).toBe('upNextMissing');
    expect(
      bucket(
        rows([
          ['owned', 'read', '2020-01-01'],
          ['none', 'unread', '2027-05-01'],
        ]),
        recent,
      ),
    ).toBe('caughtUp');
    expect(
      bucket(
        rows([
          ['owned', 'read', '2020-01-01'],
          ['owned', 'unread', '2021-01-01'],
        ]),
        old,
      ),
    ).toBe('stalled');
    expect(
      bucket(
        rows([
          ['owned', 'unread', '2020-01-01'],
          ['owned', 'unread', '2021-01-01'],
        ]),
        null,
      ),
    ).toBe('notStarted');
    expect(
      bucket(
        rows([
          ['owned', 'read', '2020-01-01'],
          ['none', 'read', '2021-01-01'],
        ]),
        recent,
      ),
    ).toBe('finished');
    expect(
      bucket(
        rows([
          ['owned', 'read', '2020-01-01'],
          ['none', 'unread', '2027-05-01'],
        ]),
        recent,
        true,
      ),
    ).toBe('finished');
  });
});
