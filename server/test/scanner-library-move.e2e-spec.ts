import { randomUUID } from 'crypto';
import { copyFile, mkdir, rename, unlink } from 'fs/promises';
import { join } from 'path';

import { eq } from 'drizzle-orm';

import { libraries } from '../src/db/schema';
import { createFixtureTree, file, type FixtureEntry, type FixtureTree } from './e2e/scanner/scanner-fixture-builder';
import {
  assertNoIntegrityViolations,
  closeScannerE2EContext,
  createScannerE2EContext,
  loadLibraryBookState,
  seedLibrary,
  triggerAndWaitForLibraryScan,
  type ScannerE2EContext,
} from './e2e/scanner/scanner-harness';

const TIMEOUT_MS = 60_000;

interface Move {
  name: string;
  entries: FixtureEntry[];
  /** Files the book holds after the move, below library B. */
  files: string[];
  move: (from: string, to: string) => Promise<void>;
}

async function copyThenDelete(from: string, to: string, names: string[]): Promise<void> {
  await mkdir(to, { recursive: true });
  for (const name of names) {
    await copyFile(join(from, name), join(to, name));
    await unlink(join(from, name));
  }
}

const MOVES: Move[] = [
  {
    name: 'its whole folder, renamed on one disk',
    entries: [file('a/Dune/dune.epub'), file('a/Dune/dune.pdf'), file('a/Dune/cover.jpg')],
    files: ['Dune/cover.jpg', 'Dune/dune.epub', 'Dune/dune.pdf'],
    move: (from, to) => rename(from, to),
  },
  {
    name: 'its whole folder, copied to another disk and deleted',
    entries: [file('a/Dune/dune.epub'), file('a/Dune/dune.pdf'), file('a/Dune/cover.jpg')],
    files: ['Dune/cover.jpg', 'Dune/dune.epub', 'Dune/dune.pdf'],
    move: (from, to) => copyThenDelete(from, to, ['dune.epub', 'dune.pdf', 'cover.jpg']),
  },
  {
    name: 'one of its two formats, the other deleted',
    entries: [file('a/Dune/dune.epub'), file('a/Dune/dune.pdf')],
    files: ['Dune/dune.epub'],
    move: async (from, to) => {
      await unlink(join(from, 'dune.pdf'));
      await rename(from, to);
    },
  },
  {
    name: 'its book file, the cover deleted',
    entries: [file('a/Dune/dune.epub'), file('a/Dune/cover.jpg')],
    files: ['Dune/dune.epub'],
    move: async (from, to) => {
      await unlink(join(from, 'cover.jpg'));
      await rename(from, to);
    },
  },
];

describe('A book moved between two libraries (e2e)', () => {
  let context: ScannerE2EContext;

  beforeAll(async () => {
    context = await createScannerE2EContext();
  });

  afterAll(async () => {
    await closeScannerE2EContext(context);
  });

  async function moveBook(fixture: FixtureTree, { move, files }: Move, newLibraryScannedBefore: boolean): Promise<void> {
    const roots = { a: join(fixture.rootPath, 'a'), b: join(fixture.rootPath, 'b') };
    await mkdir(roots.b);
    const seed = (rootPath: string) => seedLibrary(context.db, { rootPath, mode: 'book_per_folder', name: `library-move-${randomUUID()}` });
    const a = await seed(roots.a);
    const b = await seed(roots.b);
    try {
      await triggerAndWaitForLibraryScan(context, a.libraryId);
      if (newLibraryScannedBefore) await triggerAndWaitForLibraryScan(context, b.libraryId);
      await move(join(roots.a, 'Dune'), join(roots.b, 'Dune'));

      const expected = [{ folderPath: join(roots.b, 'Dune'), filePaths: files.map((path) => join(roots.b, path)) }];
      const held = async () => (await loadLibraryBookState(context.db, b.libraryId)).map(({ folderPath, filePaths }) => ({ folderPath, filePaths }));

      await triggerAndWaitForLibraryScan(context, a.libraryId);
      await triggerAndWaitForLibraryScan(context, b.libraryId);
      const first = await held();
      await triggerAndWaitForLibraryScan(context, a.libraryId);
      await triggerAndWaitForLibraryScan(context, b.libraryId);
      const second = await held();

      expect({ first, second }).toEqual({ first: expected, second: expected });
      expect(await loadLibraryBookState(context.db, a.libraryId)).toEqual([]);
      await assertNoIntegrityViolations(context.db);
    } finally {
      for (const { libraryId } of [a, b]) await context.db.delete(libraries).where(eq(libraries.id, libraryId));
    }
  }

  describe.each([
    ['a library never scanned before', false],
    ['a library scanned before', true],
  ])('into %s', (_name, newLibraryScannedBefore) => {
    it.each(MOVES)(
      'holds only the files it has now: $name',
      async (scenario) => {
        const fixture = await createFixtureTree(scenario.entries, 'scanner-library-move-');
        try {
          await moveBook(fixture, scenario, newLibraryScannedBefore);
        } finally {
          await fixture.cleanup();
        }
      },
      TIMEOUT_MS,
    );
  });
});
