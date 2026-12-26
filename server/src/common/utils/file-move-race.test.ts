import { lstat, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppSettingsService } from '../../modules/app-settings/app-settings.service';
import { UploadDestinationExistsError, UploadStorageService } from '../../modules/upload/upload-storage.service';
import { FileDestinationExistsError, moveFile, moveFileBack } from './file-move.utils';

const disk = vi.hoisted(() => ({
  linkFailure: null as string | null,
  linksAsSymlink: false,
  crossDevice: false,
  unlinkFailure: null as string | null,
}));

vi.mock('fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs/promises')>();
  const failure = (code: string) => Object.assign(new Error(`Injected ${code}`), { code });
  const crosses = (from: string, to: string) => disk.crossDevice && from.includes('/incoming/') !== to.includes('/incoming/');
  return {
    ...actual,
    link: vi.fn(async (from: string, to: string) => {
      if (crosses(from, to)) throw failure('EXDEV');
      if (disk.linkFailure) throw failure(disk.linkFailure);
      if (disk.linksAsSymlink) return actual.symlink(from, to);
      return actual.link(from, to);
    }),
    rename: vi.fn(async (from: string, to: string) => {
      if (crosses(from, to)) throw failure('EXDEV');
      return actual.rename(from, to);
    }),
    unlink: vi.fn(async (path: string) => {
      if (disk.unlinkFailure && path.includes(disk.unlinkFailure)) throw failure('EACCES');
      return actual.unlink(path);
    }),
  };
});

const WRITERS = 12;

describe('two writers and one destination', () => {
  let dir: string;
  let incoming: string;
  let destination: string;
  const storage = new UploadStorageService({} as AppSettingsService);

  beforeEach(async () => {
    Object.assign(disk, { linkFailure: null, linksAsSymlink: false, crossDevice: false, unlinkFailure: null });
    dir = await mkdtemp(join(tmpdir(), 'placement-race-'));
    incoming = join(dir, 'incoming');
    destination = join(dir, 'library', 'book.epub');
    await mkdir(incoming);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function sources(): Promise<string[]> {
    const paths = Array.from({ length: WRITERS }, (_, index) => join(incoming, `${index}.epub`));
    await Promise.all(paths.map((path, index) => writeFile(path, `bytes of ${index}`)));
    return paths;
  }

  const movers = [
    { name: 'moveFile', move: (from: string, to: string) => moveFile(from, to), refusal: FileDestinationExistsError },
    { name: 'moveFileBack', move: (from: string, to: string) => moveFileBack(from, to), refusal: FileDestinationExistsError },
    { name: 'moveToPath', move: (from: string, to: string) => storage.moveToPath(from, to), refusal: UploadDestinationExistsError },
  ];
  const disks = [
    { disk: 'one disk', crossDevice: false, linkFailure: null },
    { disk: 'two disks', crossDevice: true, linkFailure: null },
    { disk: 'a disk without hard links', crossDevice: false, linkFailure: 'EPERM' },
    { disk: 'two disks without hard links', crossDevice: true, linkFailure: 'EPERM' },
  ];

  describe.each(movers)('$name', ({ move, refusal }) => {
    it.each(disks)('lets exactly one of many parallel writers in on $disk', async ({ crossDevice, linkFailure }) => {
      Object.assign(disk, { crossDevice, linkFailure });
      const paths = await sources();

      const results = await Promise.allSettled(paths.map((path) => move(path, destination)));

      const winners = results.flatMap((result, index) => (result.status === 'fulfilled' ? [index] : []));
      expect(winners).toHaveLength(1);
      for (const result of results) if (result.status === 'rejected') expect(result.reason).toBeInstanceOf(refusal);
      expect(await readFile(destination, 'utf8')).toBe(`bytes of ${winners[0]}`);
      expect(await readdir(join(dir, 'library'))).toEqual(['book.epub']);
      const left = (await readdir(incoming)).sort();
      expect(left).toEqual(
        paths
          .map((_, index) => `${index}.epub`)
          .filter((name) => name !== `${winners[0]}.epub`)
          .sort(),
      );
    });

    it.each(disks)('keeps the file already there and the source on $disk', async ({ crossDevice, linkFailure }) => {
      Object.assign(disk, { crossDevice, linkFailure });
      const [source] = await sources();
      await mkdir(join(dir, 'library'));
      await writeFile(destination, 'someone else');

      await expect(move(source!, destination)).rejects.toBeInstanceOf(refusal);

      expect(await readFile(destination, 'utf8')).toBe('someone else');
      expect(await readFile(source!, 'utf8')).toBe('bytes of 0');
    });
  });

  it('keeps the inode when it moves on one disk', async () => {
    const [source] = await sources();
    const before = await stat(source!);

    await moveFile(source!, destination);

    expect((await stat(destination)).ino).toBe(before.ino);
  });

  it('copies the bytes when the filesystem answers a link with a symlink', async () => {
    const [source] = await sources();
    disk.linksAsSymlink = true;

    await expect(moveFile(source!, destination)).resolves.toMatchObject({ crossDevice: true });

    expect((await lstat(destination)).isFile()).toBe(true);
    expect(await readFile(destination, 'utf8')).toBe('bytes of 0');
  });

  it('takes the new name back when the old one cannot be removed', async () => {
    const [source] = await sources();
    disk.unlinkFailure = '/incoming/0.epub';

    await expect(moveFile(source!, destination)).rejects.toMatchObject({ code: 'EACCES' });

    expect(await readFile(source!, 'utf8')).toBe('bytes of 0');
    await expect(stat(destination)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
