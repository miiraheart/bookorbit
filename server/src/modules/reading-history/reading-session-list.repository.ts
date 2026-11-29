import { Inject, Injectable } from '@nestjs/common';
import { type SQL, and, inArray, notInArray, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type {
  ReadingSessionListItem,
  ReadingSessionListKind,
  ReadingSessionSource,
  ReadingSessionSourceBucket,
  ReadingSessionStatsSource,
} from '@bookorbit/types';
import { READING_SESSION_SOURCE_BUCKETS, READING_SESSION_TYPES, toReadingSessionSourceBucket } from '@bookorbit/types';

import { buildContentFilterClauses } from '../../common/utils/content-filter-sql.utils';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import { authors, bookAuthors, bookFiles, bookMetadata, books, readingSessions } from '../../db/schema';
import { readingSessionStatsSource } from '../reading-session/reading-session-stats-source';
import type { ReadingHistoryScope } from './reading-history.repository';

export interface ReadingSessionListFilter {
  source: ReadingSessionSourceBucket | null;
  kind: ReadingSessionListKind | null;
}

type Row = Record<string, unknown>;

const NATIVE_SOURCES = READING_SESSION_SOURCE_BUCKETS.filter(
  (bucket) => bucket !== 'bookorbit' && bucket !== 'audiobookshelf',
) as ReadingSessionSource[];
const fromAudiobookshelf = sql`coalesce(${readingSessions.sourceDeviceKey}, '') = 'audiobookshelf'`;
const notFromAudiobookshelf = sql`coalesce(${readingSessions.sourceDeviceKey}, '') <> 'audiobookshelf'`;

const iso = (value: unknown): string => (value instanceof Date ? value : new Date(value as string)).toISOString();
const isoOrNull = (value: unknown): string | null => (value == null ? null : iso(value));
const numOrNull = (value: unknown): number | null => (value == null ? null : Number(value));
const str = (value: unknown): string | null => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : null);

export function sessionSourceClause(source: ReadingSessionSourceBucket | null): SQL | undefined {
  if (source === null) return undefined;
  if (source === 'audiobookshelf') return fromAudiobookshelf;
  if (source === 'bookorbit') {
    return sql`${notFromAudiobookshelf} and (${readingSessions.source} is null or ${notInArray(readingSessions.source, NATIVE_SOURCES)})`;
  }
  return sql`${notFromAudiobookshelf} and ${readingSessions.source} = ${source}`;
}

export function sessionKindClause(kind: ReadingSessionListKind | null): SQL | undefined {
  if (kind === null) return undefined;
  return kind === 'listen' ? inArray(readingSessions.sessionType, ['listen', 'tts']) : sql`${readingSessions.sessionType} not in ('listen', 'tts')`;
}

/** Every session of one reader across books, newest first, limited to the books they may see. */
@Injectable()
export class ReadingSessionListRepository {
  constructor(@Inject(DB) private readonly db: NodePgDatabase<typeof schema>) {}

  private where(scope: ReadingHistoryScope, filter: ReadingSessionListFilter): SQL {
    const libraryClause =
      scope.libraryIds === null ? undefined : scope.libraryIds.length === 0 ? sql`false` : inArray(books.libraryId, scope.libraryIds);
    const contentFilters = scope.contentFilters ? buildContentFilterClauses(scope.contentFilters, this.db) : [];
    return and(
      sql`${readingSessions.userId} = ${scope.userId}`,
      libraryClause,
      ...contentFilters,
      sessionSourceClause(filter.source),
      sessionKindClause(filter.kind),
    )!;
  }

  async list(scope: ReadingHistoryScope, filter: ReadingSessionListFilter, offset: number, limit: number): Promise<ReadingSessionListItem[]> {
    const order = sql`${readingSessions.startedAt} desc, ${readingSessions.id} desc`;
    const result = await this.db.execute(sql`
      with page as (
        select ${readingSessions.id} as id
        from ${readingSessions}
        join ${books} on ${books.id} = ${readingSessions.bookId}
        where ${this.where(scope, filter)}
        order by ${order}
        limit ${limit} offset ${offset}
      )
      select
        ${readingSessions.id} as id,
        ${readingSessions.bookId} as book_id,
        ${bookMetadata.title} as title,
        coalesce((
          select json_agg(${authors.name} order by ${bookAuthors.displayOrder})
          from ${bookAuthors} join ${authors} on ${authors.id} = ${bookAuthors.authorId}
          where ${bookAuthors.bookId} = ${readingSessions.bookId}
        ), '[]'::json) as authors,
        ${bookMetadata.seriesName} as series_name,
        ${bookMetadata.seriesIndex} as series_index,
        ${bookMetadata.updatedAt} as cover_version,
        coalesce(nullif(${bookFiles.format}, ''), (select pf.format from book_files pf where pf.id = ${books.primaryFileId})) as format,
        ${readingSessions.sessionType} as session_type,
        ${readingSessionStatsSource} as source,
        ${readingSessions.startedAt} as started_at,
        ${readingSessions.endedAt} as ended_at,
        ${readingSessions.durationSeconds} as duration_seconds,
        ${readingSessions.endProgress} as end_progress
      from page
      join ${readingSessions} on ${readingSessions.id} = page.id
      join ${books} on ${books.id} = ${readingSessions.bookId}
      left join ${bookMetadata} on ${bookMetadata.bookId} = ${readingSessions.bookId}
      left join ${bookFiles} on ${bookFiles.id} = ${readingSessions.bookFileId}
      order by ${order}
    `);
    return (result.rows as Row[]).map(toItem);
  }

  async count(scope: ReadingHistoryScope, filter: ReadingSessionListFilter): Promise<number> {
    const result = await this.db.execute(sql`
      select count(*)::int as total
      from ${readingSessions}
      join ${books} on ${books.id} = ${readingSessions.bookId}
      where ${this.where(scope, filter)}
    `);
    return Number((result.rows[0] as Row | undefined)?.total ?? 0);
  }
}

function toItem(row: Row): ReadingSessionListItem {
  const sessionType = str(row.session_type);
  return {
    id: Number(row.id),
    bookId: Number(row.book_id),
    title: str(row.title),
    authors: Array.isArray(row.authors) ? (row.authors as string[]) : [],
    seriesName: str(row.series_name),
    seriesIndex: str(row.series_index),
    coverVersion: isoOrNull(row.cover_version),
    format: str(row.format),
    sessionType: (READING_SESSION_TYPES as readonly string[]).includes(sessionType ?? '')
      ? (sessionType as ReadingSessionListItem['sessionType'])
      : 'read',
    source: toReadingSessionSourceBucket(str(row.source) as ReadingSessionStatsSource | null),
    startedAt: iso(row.started_at),
    endedAt: iso(row.ended_at),
    durationSeconds: Number(row.duration_seconds ?? 0),
    endProgress: numOrNull(row.end_progress),
  };
}
