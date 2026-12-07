import type { UnlinkedWorkPair } from '../modules/work-match/work-match-pairs';
import type { WorkBookRow } from '../modules/work-match/work-match.repository';
import { mediaOf } from '../modules/work-match/work-match.service';

export const READ_ONLY_NOTICE = 'READ-ONLY: this report only ran SELECT queries, in a read-only database session. Nothing was changed.';

/**
 * The connection string the server itself would use: `DATABASE_URL`, or the one `entrypoint.sh`
 * builds from the `POSTGRES_*` variables when it is not set.
 */
export function databaseUrlFromEnv(env: NodeJS.ProcessEnv): string | null {
  if (env.DATABASE_URL) return env.DATABASE_URL;
  const { POSTGRES_USER: user, POSTGRES_PASSWORD: password, POSTGRES_DB: database } = env;
  if (!user || !password || !database) return null;
  const host = env.POSTGRES_HOST || 'postgres';
  const port = env.POSTGRES_PORT || '5432';
  return `postgres://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${encodeURIComponent(database)}`;
}

function cell(value: string): string {
  return value.replace(/\s+/g, ' ').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').trim() || '-';
}

function bookCells(row: WorkBookRow, libraryNames: ReadonlyMap<number, string>): string[] {
  const isbns = [row.isbn13, row.isbn10].filter((isbn): isbn is string => Boolean(isbn));
  return [
    String(row.bookId),
    `${libraryNames.get(row.libraryId) ?? '?'} (${row.libraryId})`,
    row.title ?? '',
    row.authors.join(', '),
    isbns.join(', '),
    row.linkGroupId === null ? '' : String(row.linkGroupId),
  ].map(cell);
}

const PAIR_HEADER = [
  'Reason',
  'Audiobook id',
  'Audiobook library',
  'Audiobook title',
  'Audiobook authors',
  'Audiobook ISBNs',
  'Audiobook link group',
  'Ebook id',
  'Ebook library',
  'Ebook title',
  'Ebook authors',
  'Ebook ISBNs',
  'Ebook link group',
];

function pairTable(pairs: UnlinkedWorkPair[], libraryNames: ReadonlyMap<number, string>): string[] {
  if (pairs.length === 0) return ['None.'];
  return [
    `| ${PAIR_HEADER.join(' | ')} |`,
    `|${PAIR_HEADER.map(() => ' --- ').join('|')}|`,
    ...pairs.map((pair) => `| ${[pair.matchedOn, ...bookCells(pair.audiobook, libraryNames), ...bookCells(pair.ebook, libraryNames)].join(' | ')} |`),
  ];
}

function countBy(pairs: UnlinkedWorkPair[], side: 'ebook' | 'audiobook'): number {
  const counts = new Map<number, number>();
  for (const pair of pairs) counts.set(pair[side].bookId, (counts.get(pair[side].bookId) ?? 0) + 1);
  return [...counts.values()].filter((count) => count > 1).length;
}

export interface UnlinkedPairsReportInput {
  pairs: UnlinkedWorkPair[];
  /** Every present book read, for the totals. */
  rows: ReadonlyArray<WorkBookRow>;
  libraryNames: ReadonlyMap<number, string>;
  generatedAt: Date;
}

/** One-line totals, for the console and the top of the report. */
export function summarizeUnlinkedPairs(pairs: UnlinkedWorkPair[]): string {
  const certain = pairs.filter((pair) => pair.confidence === 'certain');
  const probable = pairs.filter((pair) => pair.confidence === 'probable');
  const count = (list: UnlinkedWorkPair[], matchedOn: UnlinkedWorkPair['matchedOn']) => list.filter((pair) => pair.matchedOn === matchedOn).length;
  return `${pairs.length} unlinked pairs: ${certain.length} certain (${count(certain, 'isbn')} by ISBN, ${count(certain, 'provider')} by edition id), ${probable.length} probable (${count(probable, 'isbn') + count(probable, 'provider')} by ISBN or edition id without one proven language and edition, ${count(probable, 'work')} by work id, ${count(probable, 'title')} by title and author surname)`;
}

/** The markdown report: the read-only notice first, then the totals, then one table per confidence. */
export function renderUnlinkedPairsReport({ pairs, rows, libraryNames, generatedAt }: UnlinkedPairsReportInput): string {
  const certain = pairs.filter((pair) => pair.confidence === 'certain');
  const probable = pairs.filter((pair) => pair.confidence === 'probable');
  const media = rows.map(mediaOf);
  return [
    READ_ONLY_NOTICE,
    '',
    '# Unlinked ebook and audiobook pairs of the same work',
    '',
    `Generated ${generatedAt.toISOString()}. Pairs already in one link group are left out.`,
    '',
    '## Summary',
    '',
    `- Present books read: ${rows.length} (${media.filter((kinds) => kinds.includes('ebook')).length} with an ebook, ${media.filter((kinds) => kinds.includes('audiobook')).length} with an audiobook)`,
    `- ${summarizeUnlinkedPairs(pairs)}`,
    `- Audiobooks paired with more than one ebook: ${countBy(pairs, 'audiobook')}`,
    `- Ebooks paired with more than one audiobook: ${countBy(pairs, 'ebook')}`,
    '',
    `## Certain (shared ISBN or edition id, one stated language, alike editions): ${certain.length}`,
    '',
    ...pairTable(certain, libraryNames),
    '',
    `## Probable (work id, title and author surname, or an unproven language or edition): ${probable.length}`,
    '',
    ...pairTable(probable, libraryNames),
    '',
  ].join('\n');
}
