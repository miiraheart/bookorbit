import { BadRequestException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { AUDIO_FORMAT_LIST, EBOOK_FORMAT_LIST, Permission, type GroupRule } from '@bookorbit/types';

import { books } from '../../db/schema';
import { READ_ALONG_BOOK_STATES_SETTING_KEY, READ_ALONG_BOOK_STATES_VERSION } from '../read-aloud-pairs/read-along-book-states.store';
import { mediaKindsRuleToSql, readAlongStateRuleToSql } from './book-media-rules';
import { BookQueryBuilder } from './book-query-builder.service';
import { validateGroupRule } from './utils/group-rule.validator';

const dialect = new PgDialect();

function render(clause: SQL | undefined): { sql: string; params: unknown[] } {
  const query = dialect.sqlToQuery(clause!);
  return { sql: query.sql.replace(/\s+/g, ' '), params: query.params };
}

const VISIBLE = sql`SELECT ${books.id} FROM ${books} WHERE ${books.libraryId} in (14, 16)`;
const ALLOWED = sql`true`;
const VERSIONED = /rabs\.key = \$\d+ AND rabs\.value::jsonb ->> 'version' = \$\d+/;

function group(field: 'mediaKinds' | 'readAlongState', operator: string, value?: string[]): GroupRule {
  return { type: 'group', join: 'AND', rules: [{ type: 'rule', field, operator, value } as never] };
}

describe('readAlongStateRuleToSql', () => {
  it('reads ready from the built set of the current snapshot version only', () => {
    const { sql: text, params } = render(readAlongStateRuleToSql('includesAny', ['ready'], VISIBLE, ALLOWED));
    expect(text).toMatch(/^\(true and "books"\."id" IN \(SELECT jsonb_array_elements_text\(rabs\.value::jsonb -> 'built'\)::int/);
    expect(text).toMatch(VERSIONED);
    expect(params).toEqual([READ_ALONG_BOOK_STATES_SETTING_KEY, String(READ_ALONG_BOOK_STATES_VERSION)]);
    expect(text).not.toContain('library_id');
  });

  it('names the ebook of a pair as paired only when the user may open its audiobook, and never a built one', () => {
    const { sql: text } = render(readAlongStateRuleToSql('includesAny', ['paired'], VISIBLE, ALLOWED));
    expect(text).toContain('UNION SELECT p.b FROM');
    expect(text).toMatch(/WHERE p\.a IN \( ?SELECT "books"\."id" FROM "books" WHERE "books"\."library_id" in \(14, 16\)/);
    expect(text).toMatch(/and not "books"\."id" IN \(SELECT jsonb_array_elements_text/);
  });

  it('offers a pair only when the user may open both sides, and never for a book already paired or built', () => {
    const { sql: text } = render(readAlongStateRuleToSql('includesAny', ['pairable'], VISIBLE, ALLOWED));
    expect(text).toMatch(/WHERE s\.a IN \(.*library_id.*\) AND s\.b IN \(.*library_id.*\)/);
    expect(text.match(/not "books"\."id" IN/g)).toHaveLength(2);
  });

  it('ORs the chosen states and negates them for excludesAll', () => {
    expect(render(readAlongStateRuleToSql('includesAny', ['ready', 'pairable'], VISIBLE, ALLOWED)).sql).toContain(' or ');
    expect(render(readAlongStateRuleToSql('excludesAll', ['ready'], VISIBLE, ALLOWED)).sql).toMatch(/^not /);
  });

  it('matches nothing or everything for an empty list, and refuses other operators and values', () => {
    expect(render(readAlongStateRuleToSql('includesAny', [], VISIBLE, ALLOWED)).sql).toBe('1 = 0');
    expect(render(readAlongStateRuleToSql('excludesAll', [], VISIBLE, ALLOWED)).sql).toBe('1 = 1');
    expect(() => readAlongStateRuleToSql('eq', ['ready'], VISIBLE, ALLOWED)).toThrow(BadRequestException);
    expect(() => readAlongStateRuleToSql('includesAny', ['readAlongReady'], VISIBLE, ALLOWED)).toThrow(BadRequestException);
  });
});

describe('mediaKindsRuleToSql', () => {
  it('matches ebook and audio content files by the shared format lists', () => {
    const ebook = render(mediaKindsRuleToSql('includesAny', ['ebook'], VISIBLE, ALLOWED));
    expect(ebook.sql).toContain("media_bf.role = 'content'");
    expect(ebook.params).toEqual([[...EBOOK_FORMAT_LIST]]);
    expect(render(mediaKindsRuleToSql('includesAny', ['audiobook'], VISIBLE, ALLOWED)).params).toEqual([[...AUDIO_FORMAT_LIST]]);
  });

  it('counts both from one record holding both kinds, or from a pair or exact match whose two sides the user may open', () => {
    const { sql: text, params } = render(mediaKindsRuleToSql('includesAny', ['both'], VISIBLE, ALLOWED));
    expect(params.slice(0, 2)).toEqual([[...EBOOK_FORMAT_LIST], [...AUDIO_FORMAT_LIST]]);
    expect(text).toMatch(/^\(\(exists .* and exists .*\) or \(true and "books"\."id" IN/);
    expect(text).toMatch(/p\.a IN \(.*library_id.*\) AND p\.b IN \(.*library_id.*\)/);
    expect(text).toMatch(/WHERE s\.flag AND s\.a IN/);
  });

  it('refuses unknown values', () => {
    expect(() => mediaKindsRuleToSql('includesAny', ['comic'], VISIBLE, ALLOWED)).toThrow(BadRequestException);
  });
});

describe('BookQueryBuilder with the read-along fields', () => {
  const builder = new BookQueryBuilder({} as never, {} as never);
  const ctx = { accessibleLibraryIds: [14, 16], userId: 7 };

  it('scopes the counterpart to every library the user may open, not only the one browsed', () => {
    const where = render(builder.buildWhere(group('readAlongState', 'includesAny', ['paired']), { ...ctx, implicitLibraryId: 14 }));
    expect(where.sql).toContain('"books"."library_id" in');
    expect(where.sql).toMatch(/p\.a IN \( ?SELECT "books"\."id" FROM "books" WHERE "books"\."library_id" in \(\$\d+, \$\d+\)/);
    expect(render(builder.buildWhere(group('mediaKinds', 'excludesAll', ['audiobook']), ctx)).sql).toContain('not exists');
  });
});

describe('BookQueryBuilder and the read-along right', () => {
  const builder = new BookQueryBuilder({} as never, {} as never);
  const ctx = { accessibleLibraryIds: [14, 16], userId: 7 };

  it('reads a read-along state only for a user holding the read-along right, outside demo accounts', () => {
    const where = render(builder.buildWhere(group('readAlongState', 'includesAny', ['ready']), ctx));
    expect(where.sql).toMatch(/user_permissions/);
    expect(where.params).toEqual(expect.arrayContaining([7, Permission.LibraryGenerateReadAloud, Permission.DemoRestricted]));
    expect(where.sql).toMatch(/is_superuser/);
  });

  it("follows the rights of the request itself when it has them, so an API key's narrower rights count", () => {
    const keyWithout = { isSuperuser: false, permissions: [Permission.BookRequestAccess] };
    const narrowed = render(builder.buildWhere(group('readAlongState', 'includesAny', ['ready']), { ...ctx, viewer: keyWithout }));
    expect(narrowed.sql).toMatch(/\(false and /);
    expect(narrowed.sql).not.toMatch(/user_permissions/);
    const allowed = render(
      builder.buildWhere(group('readAlongState', 'includesAny', ['ready']), {
        ...ctx,
        viewer: { isSuperuser: false, permissions: [Permission.LibraryGenerateReadAloud] },
      }),
    );
    expect(allowed.sql).toMatch(/^\("books"\."library_id" in \(\$1, \$2\) and \(true and /);
    const demo = { isSuperuser: true, permissions: [Permission.DemoRestricted] };
    expect(render(builder.buildWhere(group('readAlongState', 'includesAny', ['ready']), { ...ctx, viewer: demo })).sql).toMatch(/\(false and /);
  });

  it('gives every book no state without a user, so excludesAll keeps them all', () => {
    const none = { accessibleLibraryIds: [14, 16] };
    expect(render(builder.buildWhere(group('readAlongState', 'includesAny', ['ready']), none)).sql).toMatch(/\(false and /);
    expect(render(builder.buildWhere(group('readAlongState', 'excludesAll', ['ready']), none)).sql).toMatch(/not \(false and /);
  });

  it('counts both from read-along pairs only with the right, and from one record holding both kinds for anyone', () => {
    const { sql: text } = render(builder.buildWhere(group('mediaKinds', 'includesAny', ['both']), ctx));
    expect(text).toMatch(/\(exists .* and exists .*\) or \(\(.*user_permissions.*\) and "books"\."id" IN/);
    const plain = render(builder.buildWhere(group('mediaKinds', 'includesAny', ['ebook']), ctx));
    expect(plain.sql).not.toMatch(/user_permissions/);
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
