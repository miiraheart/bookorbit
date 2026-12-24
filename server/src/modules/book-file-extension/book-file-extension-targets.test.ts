import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import { formatAllowed, nameTakenOnDisk, renamedPath, targetFormatFor } from './book-file-extension-targets';

describe('book file extension targets', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'extension-targets-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('keeps the folder and the name and swaps the extension', () => {
    expect(renamedPath('/books/ReadLater/How To Draw Flowers - Pbk.epub', 'pdf')).toBe('/books/ReadLater/How To Draw Flowers - Pbk.pdf');
    expect(renamedPath('/books/Therapy/IFS Workbook.EPUB', 'mobi')).toBe('/books/Therapy/IFS Workbook.mobi');
  });

  it('drops a kepub part with the epub one', () => {
    expect(renamedPath('/books/a/Book.kepub.epub', 'pdf')).toBe('/books/a/Book.pdf');
  });

  it('refuses a name that does not end in .epub', () => {
    expect(renamedPath('/books/a/Book.pdf', 'pdf')).toBeNull();
  });

  it('maps a pdf problem to pdf and leaves cut-off and not-epub without a format', async () => {
    const path = join(directory, 'file.epub');
    await writeFile(path, '%PDF-1.7');
    expect(await targetFormatFor(path, 'pdf')).toBe('pdf');
    expect(await targetFormatFor(path, 'cut-off')).toBeNull();
    expect(await targetFormatFor(path, 'not-epub')).toBeNull();
  });

  it('reads a Kindle file header to choose between mobi and azw3', async () => {
    const bytes = Buffer.alloc(400, 0);
    bytes.write('BOOKMOBI', 60, 'latin1');
    bytes.writeUInt32BE(100, 78);
    bytes.write('MOBI', 116, 'latin1');
    bytes.writeUInt32BE(8, 136);
    const path = join(directory, 'kindle.epub');
    await writeFile(path, bytes);
    expect(await targetFormatFor(path, 'mobi')).toBe('azw3');
  });

  it('finds a name already used in the folder whatever its case', async () => {
    await writeFile(join(directory, 'Charlotte.PDF'), 'x');
    expect(await nameTakenOnDisk(join(directory, 'charlotte.pdf'))).toBe(true);
    expect(await nameTakenOnDisk(join(directory, 'Other.pdf'))).toBe(false);
  });

  it('reads a folder once when many names in it are checked with one shared listing', async () => {
    await writeFile(join(directory, 'Charlotte.PDF'), 'x');
    const listings = new Map<string, Promise<Set<string>>>();

    expect(await nameTakenOnDisk(join(directory, 'charlotte.pdf'), listings)).toBe(true);
    expect(await nameTakenOnDisk(join(directory, 'Other.pdf'), listings)).toBe(false);
    expect(await nameTakenOnDisk(join(directory, 'CHARLOTTE.pdf'), listings)).toBe(true);
    expect([...listings.keys()]).toEqual([directory]);
  });

  it('allows every format in a library that names none, and only the named ones otherwise', () => {
    expect(formatAllowed([], 'pdf')).toBe(true);
    expect(formatAllowed(['epub', 'PDF'], 'pdf')).toBe(true);
    expect(formatAllowed(['epub'], 'mobi')).toBe(false);
  });
});
