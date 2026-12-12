import { BadRequestException } from '@nestjs/common';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { AUDIO_FORMAT_LIST, EBOOK_FORMAT_LIST, type GroupRule } from '@bookorbit/types';

import { READ_ALONG_BOOK_STATES_SETTING_KEY } from '../read-aloud-pairs/read-along-book-states.store';
import { cefrRuleToSql, mediaKindsRuleToSql, readAlongStateRuleToSql } from './book-media-rules';
import { BookQueryBuilder } from './book-query-builder.service';
import { validateGroupRule } from './utils/group-rule.validator';

const dialect = new PgDialect();

function render(clause: SQL | undefined): { sql: string; params: unknown[] } {
  const query = dialect.sqlToQuery(clause!);
  return { sql: query.sql.replace(/\s+/g, ' '), params: query.params };
}

const SNAPSHOT_SET =
  /"books"\."id" = ANY\(ARRAY\( SELECT jsonb_array_elements_text\(rabs\.value::jsonb -> \$\d+\)::int FROM app_settings rabs WHERE rabs\.key = \$\d+ \)\)/;

function group(field: 'mediaKinds' | 'readAlongState' | 'cefr', operator: string, value?: string[]): GroupRule {
  return { type: 'group', join: 'AND', rules: [{ type: 'rule', field, operator, value } as never] };
}

describe('readAlongStateRuleToSql', () => {
  it('reads the matching snapshot set once, as one array', () => {
    const { sql, params } = render(readAlongStateRuleToSql('includesAny', ['paired']));
    expect(sql).toMatch(SNAPSHOT_SET);
    expect(params).toEqual(['paired', READ_ALONG_BOOK_STATES_SETTING_KEY]);
  });

  it('ORs the chosen states and negates them for excludesAll', () => {
    const any = render(readAlongStateRuleToSql('includesAny', ['ready', 'pairable']));
    expect(any.params).toEqual(['ready', READ_ALONG_BOOK_STATES_SETTING_KEY, 'pairable', READ_ALONG_BOOK_STATES_SETTING_KEY]);
    expect(any.sql).toContain(' or ');
    expect(render(readAlongStateRuleToSql('excludesAll', ['ready'])).sql).toMatch(/^not /);
  });

  it('matches nothing or everything for an empty list, and refuses other operators and values', () => {
    expect(render(readAlongStateRuleToSql('includesAny', [])).sql).toBe('1 = 0');
    expect(render(readAlongStateRuleToSql('excludesAll', [])).sql).toBe('1 = 1');
    expect(() => readAlongStateRuleToSql('eq', ['ready'])).toThrow(BadRequestException);
    expect(() => readAlongStateRuleToSql('includesAny', ['readAlongReady'])).toThrow(BadRequestException);
  });
});

describe('mediaKindsRuleToSql', () => {
  it('matches ebook and audio content files by the shared format lists', () => {
    const ebook = render(mediaKindsRuleToSql('includesAny', ['ebook']));
    expect(ebook.sql).toContain("media_bf.role = 'content'");
    expect(ebook.params).toEqual([[...EBOOK_FORMAT_LIST]]);
    expect(render(mediaKindsRuleToSql('includesAny', ['audiobook'])).params).toEqual([[...AUDIO_FORMAT_LIST]]);
  });

  it('counts both from one record holding both kinds or from the cross-record snapshot set', () => {
    const { sql, params } = render(mediaKindsRuleToSql('includesAny', ['both']));
    expect(params).toEqual([[...EBOOK_FORMAT_LIST], [...AUDIO_FORMAT_LIST], 'both', READ_ALONG_BOOK_STATES_SETTING_KEY]);
    expect(sql).toMatch(/^\(\(exists .* and exists .*\) or "books"\."id" = ANY/);
  });

  it('refuses unknown values', () => {
    expect(() => mediaKindsRuleToSql('includesAny', ['comic'])).toThrow(BadRequestException);
  });
});

describe('cefrRuleToSql', () => {
  const LEVEL_EXISTS = /^exists \( SELECT 1 FROM "discover_book_levels" l WHERE l\.book_id = "books"\."id" AND l\.cefr = ANY\(\$1::text\[\]\) \)$/;

  it('matches books with a measured level among the chosen ones, as one array', () => {
    const { sql, params } = render(cefrRuleToSql('includesAny', ['B1+', 'C1']));
    expect(sql.trim()).toMatch(LEVEL_EXISTS);
    expect(params).toEqual([['B1+', 'C1']]);
  });

  it('negates the same lookup for excludesAll, so a book never measured matches it', () => {
    const { sql, params } = render(cefrRuleToSql('excludesAll', ['B2']));
    expect(sql).toMatch(/^not exists \( SELECT 1 FROM "discover_book_levels" l /);
    expect(params).toEqual([['B2']]);
  });

  it('matches nothing or everything for an empty list', () => {
    expect(render(cefrRuleToSql('includesAny', [])).sql).toBe('1 = 0');
    expect(render(cefrRuleToSql('excludesAll', undefined)).sql).toBe('1 = 1');
  });

  it('refuses levels it does not offer and other operators', () => {
    for (const level of ['A1', 'A2', 'A2+', 'C2', 'b1', 'B3']) {
      expect(() => cefrRuleToSql('includesAny', [level])).toThrow(BadRequestException);
    }
    expect(() => cefrRuleToSql('excludesAll', ['B1', 'C2'])).toThrow(BadRequestException);
    expect(() => cefrRuleToSql('eq', ['B1'])).toThrow(BadRequestException);
  });

  it('is accepted by the validator with the offered levels only, and builds inside the library scope', () => {
    expect(validateGroupRule(group('cefr', 'includesAny', ['B1', 'B1+', 'B2', 'B2+', 'C1', 'C1+']))).not.toBeNull();
    expect(() => validateGroupRule(group('cefr', 'includesAny', ['A2']))).toThrow();
    expect(() => validateGroupRule(group('cefr', 'eq', ['B1']))).toThrow();
    const builder = new BookQueryBuilder({} as never, {} as never);
    const where = render(builder.buildWhere(group('cefr', 'excludesAll', ['C1+']), { accessibleLibraryIds: [14], userId: 7 }));
    expect(where.sql).toContain('"books"."library_id" in');
    expect(where.sql).toContain('not exists ( SELECT 1 FROM "discover_book_levels" l');
  });
});

describe('BookQueryBuilder with the read-along fields', () => {
  const builder = new BookQueryBuilder({} as never, {} as never);
  const ctx = { accessibleLibraryIds: [14, 16], userId: 7 };

  it('builds both fields inside the library scope every caller shares', () => {
    const where = render(builder.buildWhere(group('readAlongState', 'includesAny', ['ready']), ctx));
    expect(where.sql).toContain('"books"."library_id" in');
    expect(where.sql).toMatch(SNAPSHOT_SET);
    expect(render(builder.buildWhere(group('mediaKinds', 'excludesAll', ['audiobook']), ctx)).sql).toContain('not exists');
  });
});

describe('validateGroupRule with the read-along fields', () => {
  it('accepts the known values with list operators only', () => {
    expect(validateGroupRule(group('mediaKinds', 'includesAny', ['ebook', 'both']))).not.toBeNull();
    expect(validateGroupRule(group('readAlongState', 'excludesAll', ['pairable']))).not.toBeNull();
    expect(() => validateGroupRule(group('readAlongState', 'includesAny', ['epub:readalong']))).toThrow();
    expect(() => validateGroupRule(group('mediaKinds', 'includesAny', ['comic']))).toThrow();
    expect(() => validateGroupRule(group('mediaKinds', 'eq', ['ebook']))).toThrow();
  });
});
