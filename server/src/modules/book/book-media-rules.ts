import { BadRequestException } from '@nestjs/common';
import { and, not, or, sql, type SQL } from 'drizzle-orm';
import { AUDIO_FORMAT_LIST, EBOOK_FORMAT_LIST, type MediaKindFilterValue, type ReadAlongBookState } from '@bookorbit/types';

import { books } from '../../db/schema';
import { READ_ALONG_BOOK_STATES_SETTING_KEY, READ_ALONG_BOOK_STATES_VERSION } from '../read-aloud-pairs/read-along-book-states.store';

/**
 * The books one user may open, as an uncorrelated subquery (`SELECT id FROM books WHERE ...`): a
 * read-along state names a counterpart only when this user may open it, as the cards do.
 */
export type VisibleBooksSql = SQL;

/** One relation of the snapshot as rows (a, b, flag), read only from a snapshot of this version. */
function snapshotRelation(field: 'pairs' | 'suggestions'): SQL {
  return sql`SELECT (rel.e ->> 0)::int AS a, (rel.e ->> 1)::int AS b, (rel.e ->> 2)::boolean AS flag
    FROM app_settings rabs CROSS JOIN LATERAL jsonb_array_elements(rabs.value::jsonb -> ${field}) AS rel(e)
    WHERE rabs.key = ${READ_ALONG_BOOK_STATES_SETTING_KEY} AND rabs.value::jsonb ->> 'version' = ${String(READ_ALONG_BOOK_STATES_VERSION)}`;
}

function builtIds(): SQL {
  return sql`SELECT jsonb_array_elements_text(rabs.value::jsonb -> 'built')::int
    FROM app_settings rabs
    WHERE rabs.key = ${READ_ALONG_BOOK_STATES_SETTING_KEY} AND rabs.value::jsonb ->> 'version' = ${String(READ_ALONG_BOOK_STATES_VERSION)}`;
}

/** An audiobook with a stored pair, or the ebook of one whose audiobook this user may open. */
function pairedIds(visible: VisibleBooksSql): SQL {
  return sql`SELECT p.a FROM (${snapshotRelation('pairs')}) p
    UNION SELECT p.b FROM (${snapshotRelation('pairs')}) p WHERE p.a IN (${visible})`;
}

/** Either side of a suggestion whose two sides this user may open. */
function pairableIds(visible: VisibleBooksSql): SQL {
  const shown = sql`SELECT s.a, s.b FROM (${snapshotRelation('suggestions')}) s WHERE s.a IN (${visible}) AND s.b IN (${visible})`;
  return sql`SELECT v.a FROM (${shown}) v UNION SELECT v.b FROM (${shown}) v`;
}

/** Either side of a pair, or of an exact suggestion, whose two sides this user may open. */
function bothIds(visible: VisibleBooksSql): SQL {
  const linked = sql`SELECT p.a, p.b FROM (${snapshotRelation('pairs')}) p WHERE p.a IN (${visible}) AND p.b IN (${visible})
    UNION SELECT s.a, s.b FROM (${snapshotRelation('suggestions')}) s WHERE s.flag AND s.a IN (${visible}) AND s.b IN (${visible})`;
  return sql`SELECT l.a FROM (${linked}) l UNION SELECT l.b FROM (${linked}) l`;
}

function inIds(ids: SQL): SQL {
  return sql`${books.id} IN (${ids})`;
}

function hasContentFormat(formats: readonly string[]): SQL {
  return sql`exists (
    SELECT 1 FROM book_files media_bf
    WHERE media_bf.book_id = ${books.id} AND media_bf.role = 'content'
      AND lower(media_bf.format) = ANY(${sql.param([...formats])}::text[])
  )`;
}

function setRuleToSql<T extends string>(field: string, operator: string, values: readonly string[] | undefined, clauseFor: (value: T) => SQL): SQL {
  const match = values?.length ? or(...values.map((value) => clauseFor(value as T))) : undefined;
  switch (operator) {
    case 'includesAny':
      return match ?? sql`1 = 0`;
    case 'excludesAll':
      return match ? not(match) : sql`1 = 1`;
    default:
      throw new BadRequestException(`Invalid operator '${operator}' for ${field} field`);
  }
}

/** `both` is one record holding both kinds, or one side of a read-along pair or exact match. */
export function mediaKindsRuleToSql(operator: string, values: readonly string[] | undefined, visible: VisibleBooksSql): SQL {
  return setRuleToSql<MediaKindFilterValue>('mediaKinds', operator, values, (value) => {
    switch (value) {
      case 'ebook':
        return hasContentFormat(EBOOK_FORMAT_LIST);
      case 'audiobook':
        return hasContentFormat(AUDIO_FORMAT_LIST);
      case 'both':
        return or(and(hasContentFormat(EBOOK_FORMAT_LIST), hasContentFormat(AUDIO_FORMAT_LIST))!, inIds(bothIds(visible)))!;
      default:
        throw new BadRequestException(`Unknown mediaKinds value '${String(value)}'`);
    }
  });
}

/** The states the cards show (`readAlongStatesForUser`), one exclusive state per book: ready, then paired, then pairable. */
export function readAlongStateRuleToSql(operator: string, values: readonly string[] | undefined, visible: VisibleBooksSql): SQL {
  return setRuleToSql<ReadAlongBookState>('readAlongState', operator, values, (value) => {
    switch (value) {
      case 'ready':
        return inIds(builtIds());
      case 'paired':
        return and(inIds(pairedIds(visible)), not(inIds(builtIds())))!;
      case 'pairable':
        return and(inIds(pairableIds(visible)), not(inIds(pairedIds(visible))), not(inIds(builtIds())))!;
      default:
        throw new BadRequestException(`Unknown readAlongState value '${String(value)}'`);
    }
  });
}
