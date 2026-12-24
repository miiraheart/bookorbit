/**
 * Discover ownership against a real Postgres: which library copies titled like a Discover book are worth a
 * work check, which copies the checked works prove to be that book (by Goodreads edition id or ISBN), the
 * copies linked to them, and their file formats. A title alike is never ownership on its own.
 */
import { randomUUID } from 'crypto';

import { eq, inArray, like } from 'drizzle-orm';

import * as schema from '../src/db/schema';
import { DiscoverFrenchRepository } from '../src/modules/discover/discover-french.repository';
import { DiscoverHoldingsRepository } from '../src/modules/discover/discover-holdings.repository';
import { DiscoverRepository } from '../src/modules/discover/discover.repository';
import type { ParsedBook } from '../src/modules/discover/parsers/goodreads-page-utils';
import {
  closeAuthorizationMatrixE2EContext,
  createAuthorizationMatrixE2EContext,
  createLibraryWithFolder,
  type AuthorizationMatrixE2EContext,
  type CreatedLibrary,
} from './e2e/authorization-matrix/authorization-matrix-harness';

let inoSequence = 980_000;

describe('Discover holdings (e2e)', { timeout: 90_000 }, () => {
  let ctx!: AuthorizationMatrixE2EContext;
  let library!: CreatedLibrary;
  let holdings!: DiscoverHoldingsRepository;
  let french!: DiscoverFrenchRepository;
  const run = String(Date.now()).slice(-7);
  const gid = (n: number) => `${run}${n}`;
  const ids: Record<string, number> = {};

  async function copy(
    name: string,
    title: string,
    meta: { goodreadsId?: string; isbn13?: string },
    formats: string[],
    status: 'present' | 'missing' = 'present',
  ) {
    const slug = `${name}-${randomUUID()}`;
    const [book] = await ctx.db
      .insert(schema.books)
      .values({ libraryId: library.libraryId, libraryFolderId: library.libraryFolderId, folderPath: `${library.folderPath}/${slug}`, status })
      .returning({ id: schema.books.id });
    await ctx.db.insert(schema.bookMetadata).values({ bookId: book!.id, title, goodreadsId: meta.goodreadsId ?? null, isbn13: meta.isbn13 ?? null });
    for (const format of formats) {
      inoSequence += 1;
      await ctx.db.insert(schema.bookFiles).values({
        bookId: book!.id,
        libraryFolderId: library.libraryFolderId,
        absolutePath: `${library.folderPath}/${slug}/${slug}.${format}`,
        relPath: `${slug}/${slug}.${format}`,
        ino: BigInt(inoSequence),
        sizeBytes: 2048,
        format,
        role: 'content',
      });
    }
    ids[name] = book!.id;
  }

  function discoverBook(id: string, title: string, author = 'Suzanne Collins'): ParsedBook {
    return {
      goodreadsId: id,
      title,
      authors: [author],
      coverUrl: null,
      description: null,
      avgRating: null,
      ratingsCount: null,
      publishedYear: null,
    };
  }

  beforeAll(async () => {
    ctx = await createAuthorizationMatrixE2EContext();
    library = await createLibraryWithFolder(ctx, { name: `discover-holdings-${randomUUID()}` });
    holdings = new DiscoverHoldingsRepository(ctx.db as never);
    french = new DiscoverFrenchRepository(ctx.db as never);
    await new DiscoverRepository(ctx.db as never).replaceFeed({
      feedKey: `e2e:${run}:chart`,
      shelf: 'chart',
      language: 'en',
      entries: [
        { book: discoverBook(gid(1), 'The Hunger Games (The Hunger Games, #1)'), tab: 'all', rank: 1, award: null },
        { book: discoverBook(gid(2), 'Catching Fire (The Hunger Games, #2)'), tab: 'all', rank: 2, award: null },
      ],
    });
    await copy('hungerEbook', 'The Hunger Games', { goodreadsId: gid(11) }, ['epub', 'pdf', 'kepub', 'jpg']);
    await copy('hungerLinked', 'The Hunger Games', {}, ['epub']);
    await copy('catchingFire', 'Catching Fire', { isbn13: `978${run}001` }, ['m4b']);
    await copy('noIds', 'Catching Fire', {}, ['epub']);
    await copy('gone', 'The Hunger Games', { goodreadsId: gid(13) }, ['epub'], 'missing');
    const [group] = await ctx.db.insert(schema.bookLinkGroups).values({ leadBookId: null }).returning({ id: schema.bookLinkGroups.id });
    await ctx.db.insert(schema.bookLinks).values([ids.hungerEbook, ids.hungerLinked].map((bookId) => ({ bookId, groupId: group!.id })));
  });

  afterAll(async () => {
    await ctx.db.delete(schema.discoverEntries).where(like(schema.discoverEntries.feedKey, `e2e:${run}:%`));
    await ctx.db.delete(schema.discoverFeeds).where(like(schema.discoverFeeds.feedKey, `e2e:${run}:%`));
    await ctx.db.delete(schema.discoverItems).where(like(schema.discoverItems.sourceId, `${run}%`));
    await ctx.db.delete(schema.discoverTitleMatches).where(like(schema.discoverTitleMatches.key, `%${run}%`));
    await ctx.db.delete(schema.bookAuthors).where(inArray(schema.bookAuthors.bookId, Object.values(ids)));
    await ctx.db.delete(schema.authors).where(like(schema.authors.name, `% ${run}`));
    await closeAuthorizationMatrixE2EContext(ctx);
  });

  it('pairs a Discover book with present copies of its title that carry a Goodreads id or an ISBN, until both works are known', async () => {
    const mine = (pairs: { itemKey: string; libraryKey: string; title: string }[]) =>
      pairs.filter((pair) => pair.itemKey.includes(run)).map((pair) => ({ itemKey: pair.itemKey, libraryKey: pair.libraryKey }));
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const [writer] = await ctx.db
      .insert(schema.authors)
      .values({ name: `Suzanne Collins ${run}` })
      .returning({ id: schema.authors.id });
    await ctx.db.insert(schema.bookAuthors).values({ bookId: ids.hungerEbook, authorId: writer!.id, displayOrder: 0 });
    expect((await holdings.unsettledPairs(since, 1000)).find((pair) => pair.itemKey === `gr:${gid(1)}`)).toEqual({
      itemKey: `gr:${gid(1)}`,
      libraryKey: `gr:${gid(11)}`,
      title: 'the hunger games',
      author: 'Suzanne Collins',
      copyAuthor: `Suzanne Collins ${run}`,
    });
    expect(mine(await holdings.unsettledPairs(since, 1000))).toEqual([
      { itemKey: `gr:${gid(1)}`, libraryKey: `gr:${gid(11)}` },
      { itemKey: `gr:${gid(2)}`, libraryKey: `isbn:978${run}001` },
    ]);
    const now = new Date();
    await french.saveMatch(`gr:${gid(1)}`, gid(1), now, `w${run}1`);
    await french.saveMatch(`gr:${gid(11)}`, gid(11), now, `w${run}1`);
    await french.saveMatch(`gr:${gid(2)}`, gid(2), now, `w${run}2`);
    expect(mine(await holdings.unsettledPairs(since, 1000))).toEqual([{ itemKey: `gr:${gid(2)}`, libraryKey: `isbn:978${run}001` }]);
    await french.saveMatch(`isbn:978${run}001`, null, now, null);
    expect(mine(await holdings.unsettledPairs(since, 1000))).toEqual([]);
  });

  it('names the present copies still being matched for each Discover book, so a page can keep the ones its viewer sees', async () => {
    await ctx.db.delete(schema.discoverTitleMatches).where(like(schema.discoverTitleMatches.key, `%${run}%`));
    expect(await holdings.checking([gid(1), gid(2)])).toEqual(
      new Map([
        [gid(1), [ids.hungerEbook]],
        [gid(2), [ids.catchingFire]],
      ]),
    );
    const now = new Date();
    await french.saveMatch(`gr:${gid(1)}`, gid(1), now, `w${run}1`);
    expect((await holdings.checking([gid(1)])).get(gid(1))).toEqual([ids.hungerEbook]);
    await french.saveMatch(`gr:${gid(11)}`, gid(11), now, `w${run}1`);
    expect(await holdings.checking([gid(1), gid(2)])).toEqual(new Map([[gid(2), [ids.catchingFire]]]));
    await french.saveMatch(`gr:${gid(2)}`, gid(2), now, `w${run}2`);
  });

  it('names each copy of the same edition in another library, so each viewer is judged on the copies they see', async () => {
    const other = await createLibraryWithFolder(ctx, { name: `discover-holdings-other-${randomUUID()}` });
    const [book] = await ctx.db
      .insert(schema.books)
      .values({ libraryId: other.libraryId, libraryFolderId: other.libraryFolderId, folderPath: `${other.folderPath}/elsewhere`, status: 'present' })
      .returning({ id: schema.books.id });
    await ctx.db.insert(schema.bookMetadata).values({ bookId: book!.id, title: 'Catching Fire', isbn13: `978${run}001` });
    expect((await holdings.checking([gid(2)])).get(gid(2))).toEqual([ids.catchingFire, book!.id].sort((a, b) => a - b));
    await ctx.db.delete(schema.books).where(eq(schema.books.id, book!.id));
  });

  it('owns a copy only when the works agree, by edition id or by ISBN, and never a missing copy', async () => {
    const now = new Date();
    await french.saveMatch(`isbn:978${run}001`, gid(21), now, `w${run}2`);
    await french.saveMatch(`gr:${gid(13)}`, gid(13), now, `w${run}1`);
    expect(await holdings.sameWork([gid(1), gid(2), gid(9)])).toEqual(
      new Map([
        [gid(1), [ids.hungerEbook]],
        [gid(2), [ids.catchingFire]],
      ]),
    );
    await french.saveMatch(`isbn:978${run}001`, gid(21), now, `w${run}9`);
    expect((await holdings.sameWork([gid(2)])).get(gid(2))).toBeUndefined();
  });

  it('adds the copies linked to an owned one, and reads their formats', async () => {
    const linked = await holdings.withLinked([ids.hungerEbook, ids.catchingFire]);
    expect([...linked.get(ids.hungerEbook)!].sort()).toEqual([ids.hungerEbook, ids.hungerLinked].sort());
    expect(linked.get(ids.catchingFire)).toEqual([ids.catchingFire]);
    const formats = await holdings.formats([ids.hungerEbook, ids.hungerLinked]);
    expect([...formats.get(ids.hungerEbook)!].sort()).toEqual(['epub', 'jpg', 'kepub', 'pdf']);
    expect(formats.get(ids.hungerLinked)).toEqual(['epub']);
    await ctx.db.update(schema.books).set({ status: 'missing' }).where(eq(schema.books.id, ids.hungerLinked));
    expect((await holdings.withLinked([ids.hungerEbook])).get(ids.hungerEbook)).toEqual([ids.hungerEbook]);
  });

  it('lists the French prize winners whose edition language is unchecked, until it is saved', async () => {
    await new DiscoverRepository(ctx.db as never).replaceFeed({
      feedKey: `e2e:${run}:prize`,
      shelf: 'award',
      language: 'fr',
      entries: [
        {
          book: discoverBook(gid(5), 'Not Everybody Lives the Same Way'),
          tab: 'literary-fiction',
          rank: 1,
          award: { name: 'Prix Goncourt', year: 2025, role: 'winner' },
        },
      ],
    });
    expect(await holdings.uncheckedPrizeEditions(10_000)).toContain(gid(5));
    expect(await holdings.uncheckedPrizeEditions(10_000)).not.toContain(gid(1));
    await holdings.saveEditionLanguage(gid(5), 'english');
    expect(await holdings.uncheckedPrizeEditions(10_000)).not.toContain(gid(5));
    const [row] = await ctx.db
      .select()
      .from(schema.discoverItems)
      .where(eq(schema.discoverItems.sourceId, gid(5)));
    expect(row.editionLanguage).toBe('english');
  });

  it('settles a copy with both ids by its Goodreads id’s work, while its ISBN still waits to be asked', async () => {
    await new DiscoverRepository(ctx.db as never).replaceFeed({
      feedKey: `e2e:${run}:both-ids`,
      shelf: 'chart',
      language: 'en',
      entries: [{ book: discoverBook(gid(4), 'Circe', 'Madeline Miller'), tab: 'all', rank: 4, award: null }],
    });
    await copy('circe', 'Circe', { goodreadsId: gid(44), isbn13: `978${run}004` }, ['epub']);
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const now = new Date();
    expect((await holdings.checking([gid(4)])).get(gid(4))).toEqual([ids.circe]);

    await french.saveMatch(`gr:${gid(4)}`, gid(4), now, `w${run}circe`);
    await french.saveMatch(`gr:${gid(44)}`, gid(44), now, null);
    expect((await holdings.checking([gid(4)])).get(gid(4))).toEqual([ids.circe]);

    await french.saveMatch(`gr:${gid(44)}`, gid(44), now, `w${run}circe`);
    expect((await holdings.checking([gid(4)])).get(gid(4))).toBeUndefined();
    expect((await holdings.sameWork([gid(4)])).get(gid(4))).toEqual([ids.circe]);
    expect((await holdings.unsettledPairs(since, 1000)).map((pair) => pair.libraryKey)).toContain(`isbn:978${run}004`);

    await french.saveMatch(`isbn:978${run}004`, null, now, null);
    expect((await holdings.checking([gid(4)])).get(gid(4))).toBeUndefined();
    expect((await holdings.sameWork([gid(4)])).get(gid(4))).toEqual([ids.circe]);
  });

  it('asks by a copy’s ISBN before its edition id, and never owns a book of the same title by someone else', async () => {
    await new DiscoverRepository(ctx.db as never).replaceFeed({
      feedKey: `e2e:${run}:same-title`,
      shelf: 'chart',
      language: 'en',
      entries: [{ book: discoverBook(gid(3), 'Dark Matter', 'Michelle Paver'), tab: 'all', rank: 3, award: null }],
    });
    await copy('darkMatter', 'Dark Matter', { goodreadsId: gid(33), isbn13: `978${run}003` }, ['epub']);
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const pair = (await holdings.unsettledPairs(since, 1000)).find((entry) => entry.itemKey === `gr:${gid(3)}`);
    expect(pair).toEqual({
      itemKey: `gr:${gid(3)}`,
      libraryKey: `isbn:978${run}003`,
      title: 'dark matter',
      author: 'Michelle Paver',
      copyAuthor: null,
    });

    const now = new Date();
    await french.saveMatch(`gr:${gid(3)}`, gid(3), now, `w${run}paver`);
    await french.saveMatch(`isbn:978${run}003`, gid(33), now, `w${run}crouch`);
    expect((await holdings.sameWork([gid(3)])).get(gid(3))).toBeUndefined();
  });
});
