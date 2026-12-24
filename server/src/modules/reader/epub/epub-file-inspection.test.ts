import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { ZipArchive } from 'archiver';

import { inspectEpubFileFields, kindleFormatOf } from './epub-file-inspection';

async function zipBytes(entries: Array<[string, string]>): Promise<Buffer> {
  const archive = new ZipArchive({ zlib: { level: 0 } });
  const chunks: Buffer[] = [];
  archive.on('data', (chunk: Buffer) => chunks.push(chunk));
  const complete = new Promise<void>((resolve, reject) => {
    archive.on('end', resolve);
    archive.on('error', reject);
  });
  for (const [name, content] of entries) archive.append(content, { name, store: name === 'mimetype' });
  await archive.finalize();
  await complete;
  return Buffer.concat(chunks);
}

const EPUB_ENTRIES: Array<[string, string]> = [
  ['mimetype', 'application/epub+zip'],
  ['META-INF/container.xml', '<?xml version="1.0"?><container version="1.0"><rootfiles></rootfiles></container>'],
];

describe('inspectEpubFileFields', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'epub-file-inspection-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  async function fixture(name: string, bytes: Buffer | string): Promise<string> {
    const path = join(directory, name);
    await writeFile(path, bytes);
    return path;
  }

  it('reports a PDF named .epub as pdf and leaves the overlay unchecked', async () => {
    const path = await fixture('drawing.epub', Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(200, 0x20)]));
    const onError = vi.fn();

    const fields = await inspectEpubFileFields(path, 'epub', onError);

    expect(onError).toHaveBeenCalledOnce();
    expect(fields).toEqual({
      mediaOverlayAvailable: false,
      mediaOverlayDurationSeconds: null,
      mediaOverlayCheckedAt: null,
      contentProblem: 'pdf',
    });
  });

  it('reports a Kindle MOBI named .epub as mobi', async () => {
    const header = Buffer.alloc(200, 0);
    header.write('BOOKMOBI', 60, 'latin1');
    const path = await fixture('workbook.epub', header);

    const fields = await inspectEpubFileFields(path, 'epub');

    expect(fields.contentProblem).toBe('mobi');
    expect(fields.mediaOverlayCheckedAt).toBeNull();
  });

  it('reports an EPUB cut off before its zip end record as cut-off', async () => {
    const whole = await zipBytes(EPUB_ENTRIES);
    const path = await fixture('pinker.epub', whole.subarray(0, whole.length - 3));

    const fields = await inspectEpubFileFields(path, 'epub');

    expect(fields.contentProblem).toBe('cut-off');
    expect(fields.mediaOverlayCheckedAt).toBeNull();
  });

  it('reports any other content as not-epub', async () => {
    const path = await fixture('notes.epub', 'Not an EPUB archive');

    const fields = await inspectEpubFileFields(path, 'epub');

    expect(fields.contentProblem).toBe('not-epub');
  });

  it('records no problem for a readable EPUB', async () => {
    const path = await fixture('fine.epub', await zipBytes(EPUB_ENTRIES));
    const onError = vi.fn();

    const fields = await inspectEpubFileFields(path, 'epub', onError);

    expect(onError).not.toHaveBeenCalled();
    expect(fields.contentProblem).toBeNull();
    expect(fields.mediaOverlayCheckedAt).toBeInstanceOf(Date);
  });

  it('records no problem when the file cannot be read, so a later scan tries again', async () => {
    const onError = vi.fn();

    const fields = await inspectEpubFileFields(join(directory, 'missing.epub'), 'epub', onError);

    expect(onError).toHaveBeenCalledOnce();
    expect(fields).toEqual({
      mediaOverlayAvailable: false,
      mediaOverlayDurationSeconds: null,
      mediaOverlayCheckedAt: null,
      contentProblem: null,
    });
  });

  it('clears the problem for a file that is not an EPUB', async () => {
    const path = await fixture('book.pdf', '%PDF-1.7\n');

    const fields = await inspectEpubFileFields(path, 'pdf');

    expect(fields.contentProblem).toBeNull();
    expect(fields.mediaOverlayCheckedAt).toBeNull();
  });
});

describe('kindleFormatOf', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'kindle-format-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  async function kindleFile(version: number | null): Promise<string> {
    const bytes = Buffer.alloc(400, 0);
    bytes.write('BOOKMOBI', 60, 'latin1');
    bytes.writeUInt32BE(100, 78);
    if (version !== null) {
      bytes.write('MOBI', 116, 'latin1');
      bytes.writeUInt32BE(version, 136);
    }
    const path = join(directory, `book-${version ?? 'none'}.epub`);
    await writeFile(path, bytes);
    return path;
  }

  it('names a KF8-only book azw3', async () => {
    expect(await kindleFormatOf(await kindleFile(8))).toBe('azw3');
  });

  it('names an older or hybrid book mobi', async () => {
    expect(await kindleFormatOf(await kindleFile(6))).toBe('mobi');
  });

  it('falls back to mobi when the first record has no MOBI header', async () => {
    expect(await kindleFormatOf(await kindleFile(null))).toBe('mobi');
  });
});
