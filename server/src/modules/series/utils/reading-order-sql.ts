import { type SQL, type SQLWrapper, sql } from 'drizzle-orm';

import { seriesIndexOrderBy, seriesIndexSortKey, type SqlSortDirection } from '../../../common/utils/series-index-sql.utils';
import type { ResolvedReadingMove } from './reading-order.utils';

/** The membership columns series order reads. */
export interface SeriesOrderColumns {
  seriesId: SQLWrapper;
  index: SQLWrapper;
  unit: SQLWrapper;
  volume: SQLWrapper;
}

/** Each series' moves for this reader. A series with none keeps plain series order. */
export type ReadingMovesBySeries = ReadonlyMap<number, readonly ResolvedReadingMove[]>;

const READ_FIRST_KEY = sql`ARRAY[-1, -1]::numeric[]`;

function movedCases(moves: ReadingMovesBySeries, columns: SeriesOrderColumns, then: (move: ResolvedReadingMove) => SQL): SQL[] {
  const onVolumeLine = sql`(${columns.unit} IS NULL OR ${columns.unit} NOT IN ('chapter', 'issue'))`;
  return [...moves].flatMap(([seriesId, list]) =>
    list.map(
      (move) =>
        sql`WHEN ${columns.seriesId} = ${seriesId} AND ${onVolumeLine} AND ${seriesIndexSortKey(columns.index)} = ${seriesIndexSortKey(sql`${move.position}::text`)} THEN ${then(move)}`,
    ),
  );
}

/**
 * The two keys a reading order adds between the run and the position: the position a book is read
 * after (its own when it is not moved) and its place among the books moved behind the same one. Positions are
 * compared by value, so "02" is moved with "2" and "3.10" never with "3.1". Null when nothing moves.
 */
export function readingOrderKeys(moves: ReadingMovesBySeries, columns: SeriesOrderColumns): { anchor: SQL; ordinal: SQL } | null {
  const anchors = movedCases(moves, columns, (move) => (move.root === null ? READ_FIRST_KEY : seriesIndexSortKey(sql`${move.root}::text`)));
  if (anchors.length === 0) return null;
  const ordinals = movedCases(moves, columns, (move) => sql.raw(String(Math.trunc(move.ordinal))));
  return {
    anchor: sql`(CASE ${sql.join(anchors, sql` `)} ELSE ${seriesIndexSortKey(columns.index)} END)`,
    ordinal: sql`(CASE ${sql.join(ordinals, sql` `)} ELSE 0 END)`,
  };
}

/** Series order with this reader's moves applied: {@link seriesIndexOrderBy} when nothing moves. */
export function readingOrderBy(moves: ReadingMovesBySeries, columns: SeriesOrderColumns, direction: SqlSortDirection): SQL[] {
  const series = seriesIndexOrderBy(columns.index, columns.unit, columns.volume, direction);
  const keys = readingOrderKeys(moves, columns);
  if (!keys) return series;
  const [rank, run, position, literal] = series;
  const dir = sql.raw(direction);
  return [rank, run, sql`${keys.anchor} ${dir} NULLS LAST`, sql`${keys.ordinal} ${dir}`, position, literal];
}
