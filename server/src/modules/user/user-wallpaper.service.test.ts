import { BadRequestException } from '@nestjs/common';
import { mkdtemp, readdir, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import sharp from 'sharp';

import { MAX_USER_WALLPAPER_BYTES, UserWallpaperService } from './user-wallpaper.service';

function picture(width: number, height: number) {
  return sharp({ create: { width, height, channels: 3, background: { r: 40, g: 120, b: 200 } } });
}

describe('UserWallpaperService', () => {
  let appData: string;
  let service: UserWallpaperService;

  beforeEach(async () => {
    appData = await mkdtemp(join(tmpdir(), 'wallpaper-'));
    service = new UserWallpaperService({ get: () => appData } as never);
  });

  afterEach(async () => {
    await rm(appData, { recursive: true, force: true });
  });

  it('stores a WebP next to the avatar and answers with its file time as version', async () => {
    const result = await service.upload(7, await picture(800, 600).png().toBuffer());

    const stored = await service.find(7);
    expect(stored?.path).toBe(join(appData, 'users', '7', 'wallpaper.webp'));
    expect(result).toEqual({ version: stored?.version });
    expect(stored?.version).toBeGreaterThan(0);
    const meta = await sharp(await readFile(stored!.path)).metadata();
    expect(meta).toMatchObject({ format: 'webp', width: 800, height: 600 });
  });

  it('caps the longest side at 3840 without enlarging small pictures', async () => {
    await service.upload(1, await picture(6000, 2000).jpeg().toBuffer());
    expect(await sharp(await readFile((await service.find(1))!.path)).metadata()).toMatchObject({ width: 3840, height: 1280 });

    await service.upload(2, await picture(300, 200).jpeg().toBuffer());
    expect(await sharp(await readFile((await service.find(2))!.path)).metadata()).toMatchObject({ width: 300, height: 200 });
  });

  it('drops the metadata of the upload and applies its orientation', async () => {
    const tagged = await picture(400, 200)
      .jpeg()
      .withMetadata({ orientation: 6, exif: { IFD0: { Copyright: 'someone', Artist: 'camera owner' } } })
      .toBuffer();
    expect((await sharp(tagged).metadata()).exif).toBeDefined();

    await service.upload(3, tagged);

    const meta = await sharp(await readFile((await service.find(3))!.path)).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
    expect(meta).toMatchObject({ width: 200, height: 400 });
  });

  it('refuses a small file that would decode past 40 megapixels', async () => {
    const huge = await sharp({ create: { width: 7000, height: 6000, channels: 3, background: { r: 0, g: 0, b: 0 } } })
      .png({ compressionLevel: 9 })
      .toBuffer();
    expect(huge.length).toBeLessThan(MAX_USER_WALLPAPER_BYTES);

    await expect(service.upload(8, huge)).rejects.toBeInstanceOf(BadRequestException);
    expect(await service.find(8)).toBeNull();
  });

  it('keeps concurrent uploads from sharing a temp file, and leaves none behind', async () => {
    const [first, second] = await Promise.all([picture(200, 100).png().toBuffer(), picture(100, 200).png().toBuffer()]);

    await Promise.all([service.upload(9, first), service.upload(9, second)]);

    expect(await readdir(join(appData, 'users', '9'))).toEqual(['wallpaper.webp']);
    const meta = await sharp(await readFile((await service.find(9))!.path)).metadata();
    expect([200, 100]).toContain(meta.width);
  });

  it('refuses an SVG even though it is an image', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>');

    await expect(service.upload(4, svg)).rejects.toThrow('Unsupported image format');
    expect(await service.find(4)).toBeNull();
  });

  it.each([
    ['empty', Buffer.alloc(0), 'File is empty'],
    ['not an image', Buffer.from('definitely not a picture'), 'Invalid image file'],
    ['too large', Buffer.alloc(MAX_USER_WALLPAPER_BYTES + 1), 'Image exceeds 10 MB limit'],
  ])('refuses a file that is %s', async (_label, bytes, message) => {
    await expect(service.upload(5, bytes)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.upload(5, bytes)).rejects.toThrow(message);
  });

  it('replaces the picture, and removes it without complaint when there is none', async () => {
    await service.upload(6, await picture(100, 100).png().toBuffer());
    await service.upload(6, await picture(120, 90).png().toBuffer());
    expect(await sharp(await readFile((await service.find(6))!.path)).metadata()).toMatchObject({ width: 120, height: 90 });

    await service.remove(6);
    expect(await service.find(6)).toBeNull();
    await expect(service.remove(6)).resolves.toBeUndefined();
  });
});
