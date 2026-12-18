/**
 * "Hide author" and "Not interested" through the real routes, for a user who never saved any Discover choice:
 * the first save creates the row, a reload keeps it, and the hidden books are gone from the hero and every shelf.
 */
import { and, eq } from 'drizzle-orm';
import type { DiscoverItem, DiscoverShelfPreferences, DiscoverTabPage } from '@bookorbit/types';

import * as schema from '../src/db/schema';
import { DiscoverRepository } from '../src/modules/discover/discover.repository';
import type { ParsedBook } from '../src/modules/goodreads-http/parsers/goodreads-page-utils';
import {
  authHeader,
  closeAuthorizationMatrixE2EContext,
  createAuthorizationMatrixE2EContext,
  createUserAndLogin,
  type AuthorizationMatrixE2EContext,
  type TestUserSession,
} from './e2e/authorization-matrix/authorization-matrix-harness';

describe('Discover hide (e2e)', { timeout: 90_000 }, () => {
  let ctx: AuthorizationMatrixE2EContext;
  let reader: TestUserSession;

  const book = (id: string, title: string, author: string): ParsedBook => ({
    goodreadsId: id,
    title,
    authors: [author],
    coverUrl: null,
    description: null,
    avgRating: 4.2,
    ratingsCount: 1000,
    publishedYear: 2025,
  });

  const get = async <T>(url: string): Promise<T> => {
    const response = await ctx.app.inject({ method: 'GET', url, headers: authHeader(reader.accessToken) });
    expect(response.statusCode).toBe(200);
    return response.json<T>();
  };

  const hide = (kind: string, key: string, label: string) =>
    ctx.app.inject({
      method: 'POST',
      url: `/api/v1/discover/preferences/hidden/${kind}`,
      headers: authHeader(reader.accessToken),
      payload: { key, label },
    });

  const shown = (page: DiscoverTabPage): DiscoverItem[] => [
    ...page.hero.map((pick) => pick.item),
    ...page.shelves.flatMap((shelf) => [...shelf.items, ...shelf.columns.flatMap((column) => column.items)]),
  ];

  beforeAll(async () => {
    ctx = await createAuthorizationMatrixE2EContext();
    reader = await createUserAndLogin(ctx, {});
    const titles = ['Onyx Storm', 'Fourth Wing', 'Iron Flame', 'The Correspondent', 'The Witch', 'Monsters of Ohio'];
    const authors = ['Rebecca Yarros', 'Rebecca Yarros', 'Rebecca Yarros', 'Virginia Evans', 'Freida McFadden', 'John Scalzi'];
    await new DiscoverRepository(ctx.db as never).replaceFeed({
      feedKey: 'gr:chart:all:week',
      shelf: 'chart',
      language: 'en',
      entries: titles.map((title, index) => ({
        book: book(String(9_100_001 + index), title, authors[index]!),
        tab: 'all' as const,
        rank: index + 1,
        award: null,
      })),
    });
  });

  afterAll(async () => {
    await closeAuthorizationMatrixE2EContext(ctx);
  });

  it('saves the first hide for a user with no Discover row, keeps it after a reload, and the page leaves those books out', async () => {
    const before = await ctx.db
      .select()
      .from(schema.userPreferences)
      .where(and(eq(schema.userPreferences.userId, reader.userId), eq(schema.userPreferences.category, 'discover')));
    expect(before).toHaveLength(0);
    expect(shown(await get<DiscoverTabPage>('/api/v1/discover/tabs/all?lang=en')).map((item) => item.authors[0])).toContain('Rebecca Yarros');

    const stored = await get<DiscoverShelfPreferences>('/api/v1/discover/preferences');
    expect(stored.hiddenAuthors).toEqual([]);
    const saved = await hide('authors', 'Rebecca Yarros', 'Rebecca Yarros');
    expect(saved.statusCode).toBe(200);
    expect(saved.json<DiscoverShelfPreferences>().hiddenAuthors).toEqual([expect.objectContaining({ key: 'rebecca yarros' })]);

    const rows = await ctx.db
      .select()
      .from(schema.userPreferences)
      .where(and(eq(schema.userPreferences.userId, reader.userId), eq(schema.userPreferences.category, 'discover')));
    expect(rows).toHaveLength(1);

    expect((await get<DiscoverShelfPreferences>('/api/v1/discover/preferences')).hiddenAuthors).toEqual([
      expect.objectContaining({ key: 'rebecca yarros' }),
    ]);
    const page = await get<DiscoverTabPage>('/api/v1/discover/tabs/all?lang=en');
    expect(shown(page).length).toBeGreaterThan(0);
    expect(shown(page).filter((item) => item.authors.includes('Rebecca Yarros'))).toEqual([]);
    expect(page.hero.filter((pick) => pick.item.authors.includes('Rebecca Yarros'))).toEqual([]);

    const saveBook = await hide('books', '9100004', 'The Correspondent');
    expect(saveBook.statusCode).toBe(200);
    const after = await get<DiscoverShelfPreferences>('/api/v1/discover/preferences');
    expect(after.hiddenAuthors).toHaveLength(1);
    expect(after.hiddenBooks).toEqual([expect.objectContaining({ key: '9100004' })]);
    expect(shown(await get<DiscoverTabPage>('/api/v1/discover/tabs/all?lang=en')).map((item) => item.title)).not.toContain('The Correspondent');
  });

  it('keeps every hide when many are sent at once and a shelf save lands in between', async () => {
    const keys = Array.from({ length: 12 }, (_, index) => String(9_200_001 + index));
    const answers = await Promise.all([
      ...keys.map((key) => hide('books', key, `Book ${key}`)),
      hide('authors', 'John Scalzi', 'John Scalzi'),
      ctx.app.inject({
        method: 'PUT',
        url: '/api/v1/discover/preferences',
        headers: authHeader(reader.accessToken),
        payload: { order: ['hidden-gems'], hidden: ['top-year'] },
      }),
    ]);
    expect(answers.map((answer) => answer.statusCode)).toEqual(answers.map(() => 200));

    const stored = await get<DiscoverShelfPreferences>('/api/v1/discover/preferences');
    expect(stored.hiddenBooks.map((entry) => entry.key)).toEqual(expect.arrayContaining(['9100004', ...keys]));
    expect(stored.hiddenBooks).toHaveLength(keys.length + 1);
    expect(stored.hiddenAuthors.map((entry) => entry.key).sort()).toEqual(['john scalzi', 'rebecca yarros']);
    expect(stored.order[0]).toBe('hidden-gems');
    expect(stored.hidden).toEqual(['top-year']);
  });

  it('shows an entry again one at a time, and refuses whole hidden lists on the shelf route', async () => {
    const shown = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/v1/discover/preferences/hidden/authors?${new URLSearchParams({ key: 'John Scalzi' })}`,
      headers: authHeader(reader.accessToken),
    });
    expect(shown.statusCode).toBe(200);
    expect(shown.json<DiscoverShelfPreferences>().hiddenAuthors.map((entry) => entry.key)).toEqual(['rebecca yarros']);

    const whole = await ctx.app.inject({
      method: 'PUT',
      url: '/api/v1/discover/preferences',
      headers: authHeader(reader.accessToken),
      payload: { hiddenAuthors: [] },
    });
    expect(whole.statusCode).toBe(400);
    expect((await get<DiscoverShelfPreferences>('/api/v1/discover/preferences')).hiddenAuthors).toHaveLength(1);

    const unknownKind = await hide('series', 'x', 'x');
    expect(unknownKind.statusCode).toBe(400);
  });
});
