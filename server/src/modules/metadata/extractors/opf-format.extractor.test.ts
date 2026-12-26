import { execFileSync } from 'child_process';
import { mkdir, mkdtemp, rm, symlink, truncate, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { OpfFormatExtractor } from './opf-format.extractor';

const IMAGE = Buffer.from('cover-bytes');

describe('OpfFormatExtractor sidecar cover', () => {
  let root: string;
  let book: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'opf-cover-'));
    book = join(root, 'book');
    await mkdir(join(book, 'images'), { recursive: true });
    await writeFile(join(root, 'outside.jpg'), IMAGE);
  });

  afterEach(() => rm(root, { recursive: true, force: true }));

  async function coverFor(href: string) {
    const opfPath = join(book, 'metadata.opf');
    await writeFile(
      opfPath,
      `<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Sidecar</dc:title></metadata>
        <guide><reference type="cover" href="${href}"/></guide>
      </package>`,
    );
    const parsed = await new OpfFormatExtractor().extract(opfPath);
    expect(parsed?.title).toBe('Sidecar');
    return parsed!.cover;
  }

  it.each(['cover.jpg', './cover.jpg', 'images/front.jpg'])('reads %s from the folder of the book', async (href) => {
    await writeFile(join(book, href), IMAGE);

    await expect(coverFor(href)).resolves.toEqual(IMAGE);
  });

  it('imports without a cover when the path leaves the folder of the book', async () => {
    await expect(coverFor('../outside.jpg')).resolves.toBeNull();
    await expect(coverFor(join(root, 'outside.jpg'))).resolves.toBeNull();
  });

  it('imports without a cover when a link leaves the folder of the book', async () => {
    await symlink(join(root, 'outside.jpg'), join(book, 'cover.jpg'));

    await expect(coverFor('cover.jpg')).resolves.toBeNull();
  });

  it('imports without a cover when the path is a named pipe', async () => {
    execFileSync('mkfifo', [join(book, 'cover.jpg')]);

    await expect(coverFor('cover.jpg')).resolves.toBeNull();
  });

  it('imports without a cover when the path is a folder or the picture is too large', async () => {
    await expect(coverFor('images')).resolves.toBeNull();

    await writeFile(join(book, 'large.jpg'), '');
    await truncate(join(book, 'large.jpg'), 32 * 1024 * 1024 + 1);
    await expect(coverFor('large.jpg')).resolves.toBeNull();
  });
});
