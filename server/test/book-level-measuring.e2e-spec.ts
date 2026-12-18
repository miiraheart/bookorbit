/**
 * Measuring reading levels against a real Postgres and the real text worker: a French book is measured and
 * its level reaches "French at my level", every other book's outcome is stored, nothing unchanged is read
 * twice, a changed file is read again, and an imported level never replaces a measured one. The word list
 * is made up: Lexique rows never go in tests.
 */
import { copyFile, mkdtemp, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { eq } from 'drizzle-orm';

import * as schema from '../src/db/schema';
import { BookLevelsRepository } from '../src/modules/book-levels/book-levels.repository';
import { BookLevelsService } from '../src/modules/book-levels/book-levels.service';
import { DiscoverLevelsRepository } from '../src/modules/discover/discover-levels.repository';
import {
  closeAuthorizationMatrixE2EContext,
  createAuthorizationMatrixE2EContext,
  createLibraryWithFolder,
  createUserAndLogin,
  type AuthorizationMatrixE2EContext,
  type CreatedLibrary,
} from './e2e/authorization-matrix/authorization-matrix-harness';

const FIXTURE = join(__dirname, '..', 'src', 'modules', 'story-guides', 'test-fixtures', 'boule-de-suif.epub');
const HEADER = 'ortho\tphon\tlemme\tcgram\tgenre\tnombre\tfreqlemfilms2\tfreqlemlivres\tfreqfilms2\tfreqlivres';
const WORDS = ['de', 'la', 'le', 'et', 'les', 'il', 'un', 'à', 'des', 'en', 'elle', 'que', 'se', 'une', 'qui', 'dans'];

describe('Measuring reading levels (e2e)', { timeout: 120_000 }, () => {
  let ctx!: AuthorizationMatrixE2EContext;
  let library!: CreatedLibrary;
  let levels!: BookLevelsService;
  let repo!: BookLevelsRepository;
  let userId = 0;
  const books: Record<string, { bookId: number; fileId: number; path: string }> = {};
  const previousPath = process.env.LEXICON_PATH;

  async function book(name: string, language: string | null, withFile = true) {
    const path = join(library.folderPath, `${name}.epub`);
    if (withFile) await copyFile(FIXTURE, path);
    const info = withFile ? await stat(path) : null;
    const [created] = await ctx.db
      .insert(schema.books)
      .values({ libraryId: library.libraryId, libraryFolderId: library.libraryFolderId, folderPath: `${library.folderPath}/${name}` })
      .returning({ id: schema.books.id });
    await ctx.db.insert(schema.bookMetadata).values({ bookId: created!.id, title: name, language });
    const [file] = await ctx.db
      .insert(schema.bookFiles)
      .values({
        bookId: created!.id,
        libraryFolderId: library.libraryFolderId,
        absolutePath: path,
        relPath: `${name}.epub`,
        ino: BigInt(900_000 + Object.keys(books).length),
        sizeBytes: info?.size ?? 2048,
        mtime: info?.mtime ?? new Date('2026-01-01T00:00:00Z'),
        format: 'epub',
        role: 'content',
      })
      .returning({ id: schema.bookFiles.id });
    books[name] = { bookId: created!.id, fileId: file!.id, path };
  }

  async function runOnce() {
    const run = await levels.request('manual', userId);
    await levels.drain();
    return (await repo.findByIds([run.id]))[0]!;
  }

  beforeAll(async () => {
    const lexiconPath = join(await mkdtemp(join(tmpdir(), 'measure-list-')), 'Lexique383.tsv');
    await writeFile(
      lexiconPath,
      [HEADER, ...WORDS.map((word, index) => [word, 'x', word, 'ART', '', '', '0', String(1000 - index), '0', '0'].join('\t'))].join('\n'),
    );
    process.env.LEXICON_PATH = lexiconPath;
    ctx = await createAuthorizationMatrixE2EContext();
    levels = ctx.app.get(BookLevelsService);
    repo = ctx.app.get(BookLevelsRepository);
    userId = (await createUserAndLogin(ctx)).userId;
    library = await createLibraryWithFolder(ctx);
    await book('french', 'fr');
    await book('english', 'en');
    await book('gone', 'fre', false);
  });

  afterAll(async () => {
    await closeAuthorizationMatrixE2EContext(ctx);
    if (previousPath === undefined) delete process.env.LEXICON_PATH;
    else process.env.LEXICON_PATH = previousPath;
  });

  const measureOf = async (name: string) =>
    (await ctx.db.select().from(schema.bookLevelMeasures).where(eq(schema.bookLevelMeasures.bookFileId, books[name]!.fileId)))[0];
  const levelOf = async (name: string) =>
    (await ctx.db.select().from(schema.discoverBookLevels).where(eq(schema.discoverBookLevels.bookId, books[name]!.bookId)))[0];

  it('measures the French book, stores what every other book came to, and gives the measured level to Discover', async () => {
    const run = await runOnce();
    expect(run).toMatchObject({
      status: 'completed',
      phase: 'measuring',
      totalBooks: 3,
      processedBooks: 3,
      measuredBooks: 1,
      skippedBooks: 1,
      failedBooks: 1,
    });

    expect(await measureOf('french')).toMatchObject({ outcome: 'measured', words: 39495, measurerVersion: 1, language: 'fr' });
    expect(await measureOf('english')).toMatchObject({ outcome: 'not-french', words: null });
    expect(await measureOf('gone')).toMatchObject({ outcome: 'unreadable' });

    const measured = await measureOf('french');
    // 39495 words make 157.98 pages.
    expect(await levelOf('french')).toMatchObject({ source: 'measure', cefr: measured!.cefr, n95: measured!.n95, pagesEst: 158 });
    expect(await levelOf('english')).toBeUndefined();
  });

  it('reads nothing unchanged again, and reads a changed file again', async () => {
    expect(await runOnce()).toMatchObject({ status: 'completed', totalBooks: 0, processedBooks: 0 });

    await ctx.db
      .update(schema.bookFiles)
      .set({ mtime: new Date('2026-12-18T00:00:00Z') })
      .where(eq(schema.bookFiles.id, books.french!.fileId));
    expect(await runOnce()).toMatchObject({ status: 'completed', totalBooks: 1, measuredBooks: 1 });
  });

  it('never lets an imported level replace a measured one', async () => {
    const before = await levelOf('french');
    await ctx.app
      .get(DiscoverLevelsRepository)
      .save(
        [
          {
            bookId: books.french!.bookId,
            path: null,
            title: 'french',
            author: '',
            cefr: 'A2',
            unknownPerPage: 1,
            n95: 100,
            pagesEst: 3,
            genres: ['polar'],
            measuredAt: null,
          },
        ],
        new Date(),
      );
    expect(await levelOf('french')).toMatchObject({ source: 'measure', cefr: before!.cefr, n95: before!.n95 });
  });
});
