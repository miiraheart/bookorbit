import { findUnlinkedWorkPairs } from '../modules/work-match/work-match-pairs';
import type { WorkBookRow } from '../modules/work-match/work-match.repository';
import { databaseUrlFromEnv, READ_ONLY_NOTICE, renderUnlinkedPairsReport, summarizeUnlinkedPairs } from './unlinked-work-pairs-report';

function book(overrides: Partial<WorkBookRow> & { bookId: number }): WorkBookRow {
  return {
    libraryId: 1,
    title: null,
    subtitle: null,
    authors: [],
    language: null,
    abridged: false,
    isbn10: null,
    isbn13: null,
    providerIds: [],
    formats: [],
    linkGroupId: null,
    ...overrides,
  };
}

const rows = [
  book({
    bookId: 2588,
    libraryId: 16,
    title: 'I Who Have Never Known Men',
    authors: ['Jacqueline Harpman'],
    formats: ['epub'],
    isbn13: '9781945492624',
    language: 'en',
  }),
  book({
    bookId: 6618,
    libraryId: 14,
    title: 'I Who Have Never Known Men',
    authors: ['TRN Harpman'],
    formats: ['m4b'],
    isbn13: '9781945492624',
    language: 'en',
    linkGroupId: 12,
  }),
  book({ bookId: 7, title: 'Pipes | and\nlines', authors: ['Ann Smith', 'Bob Jones'], formats: ['epub'] }),
  book({ bookId: 8, libraryId: 99, title: 'Pipes | and lines', authors: ['Bob Jones'], formats: ['mp3'] }),
  book({ bookId: 9, title: 'Lonely', formats: ['pdf'] }),
];
const libraryNames = new Map([
  [1, 'Books'],
  [14, 'Audiobooks'],
  [16, 'Downloads'],
]);

function render() {
  return renderUnlinkedPairsReport({ pairs: findUnlinkedWorkPairs(rows), rows, libraryNames, generatedAt: new Date('2026-12-07T10:00:00Z') });
}

describe('renderUnlinkedPairsReport', () => {
  it('opens with the read-only notice', () => {
    expect(render().split('\n')[0]).toBe(READ_ONLY_NOTICE);
  });

  it('writes the totals and one table per confidence', () => {
    const report = render();
    expect(report).toContain('- Present books read: 5 (3 with an ebook, 2 with an audiobook)');
    expect(report).toContain(
      '- 2 unlinked pairs: 1 certain (1 by ISBN, 0 by edition id), 1 probable (0 by ISBN or edition id without one proven language and edition, 0 by work id, 1 by title and author surname)',
    );
    expect(report).toContain('## Certain (shared ISBN or edition id, one stated language, alike editions): 1');
    expect(report).toContain('## Probable (work id, title and author surname, or an unproven language or edition): 1');
  });

  it('gives both books with ids, libraries, titles, authors, ISBNs and link groups', () => {
    expect(render()).toContain(
      '| isbn | 6618 | Audiobooks (14) | I Who Have Never Known Men | TRN Harpman | 9781945492624 | 12 | 2588 | Downloads (16) | I Who Have Never Known Men | Jacqueline Harpman | 9781945492624 | - |',
    );
  });

  it('escapes pipes and folds newlines so a title cannot break the table', () => {
    expect(render()).toContain(
      '| title | 8 | ? (99) | Pipes \\| and lines | Bob Jones | - | - | 7 | Books (1) | Pipes \\| and lines | Ann Smith, Bob Jones | - | - |',
    );
  });

  it('says None for an empty table', () => {
    const report = renderUnlinkedPairsReport({ pairs: [], rows: [], libraryNames, generatedAt: new Date() });
    expect(report).toContain('## Certain (shared ISBN or edition id, one stated language, alike editions): 0\n\nNone.');
    expect(summarizeUnlinkedPairs([])).toBe(
      '0 unlinked pairs: 0 certain (0 by ISBN, 0 by edition id), 0 probable (0 by ISBN or edition id without one proven language and edition, 0 by work id, 0 by title and author surname)',
    );
  });
});

describe('databaseUrlFromEnv', () => {
  it('prefers DATABASE_URL', () => {
    expect(databaseUrlFromEnv({ DATABASE_URL: 'postgres://a:b@h:1/d', POSTGRES_USER: 'x', POSTGRES_PASSWORD: 'y', POSTGRES_DB: 'z' })).toBe(
      'postgres://a:b@h:1/d',
    );
  });

  it('builds it from POSTGRES_* the way the entrypoint does, encoding each part', () => {
    expect(databaseUrlFromEnv({ POSTGRES_USER: 'book orbit', POSTGRES_PASSWORD: 'p@ss/#?', POSTGRES_DB: 'db', POSTGRES_HOST: 'bookorbit-db' })).toBe(
      'postgres://book%20orbit:p%40ss%2F%23%3F@bookorbit-db:5432/db',
    );
    expect(databaseUrlFromEnv({ POSTGRES_USER: 'u', POSTGRES_PASSWORD: 'p', POSTGRES_DB: 'd' })).toBe('postgres://u:p@postgres:5432/d');
  });

  it('is null without enough to connect', () => {
    expect(databaseUrlFromEnv({ POSTGRES_USER: 'u', POSTGRES_DB: 'd' })).toBeNull();
  });
});
