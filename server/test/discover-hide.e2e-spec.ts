/**
 * "Hide author" and "Not interested" through the real routes, for a user who never saved any Discover choice:
 * the first save creates the row, a reload keeps it, and the hidden books are gone from the hero and every shelf.
 */
import { and, eq } from 'drizzle-orm';
import type { DiscoverItem, DiscoverShelfPreferences, DiscoverTabPage } from '@bookorbit/types';

import * as schema from '../src/db/schema';
import { DiscoverRepository } from '../src/modules/discover/discover.repository';
import type { ParsedBook } from '../src/modules/discover/parsers/goodreads-page-utils';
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
    const saved = await ctx.app.inject({
      method: 'PUT',
      url: '/api/v1/discover/preferences',
      headers: authHeader(reader.accessToken),
      payload: { hiddenAuthors: [{ key: 'Rebecca Yarros', label: 'Rebecca Yarros', hiddenAt: new Date().toISOString() }] },
    });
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

    const saveBook = await ctx.app.inject({
      method: 'PUT',
      url: '/api/v1/discover/preferences',
      headers: authHeader(reader.accessToken),
      payload: { hiddenBooks: [{ key: '9100004', label: 'The Correspondent', hiddenAt: new Date().toISOString() }] },
    });
    expect(saveBook.statusCode).toBe(200);
    const after = await get<DiscoverShelfPreferences>('/api/v1/discover/preferences');
    expect(after.hiddenAuthors).toHaveLength(1);
    expect(after.hiddenBooks).toEqual([expect.objectContaining({ key: '9100004' })]);
    expect(shown(await get<DiscoverTabPage>('/api/v1/discover/tabs/all?lang=en')).map((item) => item.title)).not.toContain('The Correspondent');
  });
});
