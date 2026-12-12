import { BadRequestException } from '@nestjs/common';
import { and, not, or, sql, type SQL } from 'drizzle-orm';
import { AUDIO_FORMAT_LIST, CEFR_FILTER_LEVELS, EBOOK_FORMAT_LIST, type MediaKindFilterValue, type ReadAlongBookState } from '@bookorbit/types';

import { books, discoverBookLevels } from '../../db/schema';
import { READ_ALONG_BOOK_STATES_SETTING_KEY, type ReadAlongBookStateSet } from '../read-aloud-pairs/read-along-book-states.store';

/**
 * One id set of the read-along snapshot, read once per query. With no snapshot row the set is
 * empty, so `includesAny` matches nothing and `excludesAll` matches everything.
 */
export function inReadAlongStateSet(set: ReadAlongBookStateSet): SQL {
  return sql`${books.id} = ANY(ARRAY(
    SELECT jsonb_array_elements_text(rabs.value::jsonb -> ${set})::int
    FROM app_settings rabs WHERE rabs.key = ${READ_ALONG_BOOK_STATES_SETTING_KEY}
  ))`;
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
export function mediaKindsRuleToSql(operator: string, values?: readonly string[]): SQL {
  return setRuleToSql<MediaKindFilterValue>('mediaKinds', operator, values, (value) => {
    switch (value) {
      case 'ebook':
        return hasContentFormat(EBOOK_FORMAT_LIST);
      case 'audiobook':
        return hasContentFormat(AUDIO_FORMAT_LIST);
      case 'both':
        return or(and(hasContentFormat(EBOOK_FORMAT_LIST), hasContentFormat(AUDIO_FORMAT_LIST))!, inReadAlongStateSet('both'))!;
      default:
        throw new BadRequestException(`Unknown mediaKinds value '${String(value)}'`);
    }
  });
}

export function readAlongStateRuleToSql(operator: string, values?: readonly string[]): SQL {
  return setRuleToSql<ReadAlongBookState>('readAlongState', operator, values, (value) => {
    if (value !== 'ready' && value !== 'paired' && value !== 'pairable') {
      throw new BadRequestException(`Unknown readAlongState value '${String(value)}'`);
    }
    return inReadAlongStateSet(value);
  });
}

const CEFR_FILTER_LEVEL_SET = new Set<string>(CEFR_FILTER_LEVELS);

/** A book never measured has no level, so it matches `excludesAll` and never `includesAny`. */
export function cefrRuleToSql(operator: string, values?: readonly string[]): SQL {
  for (const value of values ?? []) {
    if (!CEFR_FILTER_LEVEL_SET.has(value)) throw new BadRequestException(`Unknown cefr value '${String(value)}'`);
  }
  const match = values?.length
    ? sql`exists (
        SELECT 1 FROM ${discoverBookLevels} l
        WHERE l.book_id = ${books.id} AND l.cefr = ANY(${sql.param([...values])}::text[])
      )`
    : undefined;
  switch (operator) {
    case 'includesAny':
      return match ?? sql`1 = 0`;
    case 'excludesAll':
      return match ? not(match) : sql`1 = 1`;
    default:
      throw new BadRequestException(`Invalid operator '${operator}' for cefr field`);
  }
}
