import 'reflect-metadata';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import { UserWallpaperController, WALLPAPER_UPLOAD_THROTTLE } from './user-wallpaper.controller';

const opened: Array<{ destroy(): void }> = [];

function fakeReply() {
  const reply = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: undefined as unknown,
    contentType: '',
    status: vi.fn((code: number) => {
      reply.statusCode = code;
      return reply;
    }),
    header: vi.fn((name: string, value: string) => {
      reply.headers[name] = value;
      return reply;
    }),
    type: vi.fn((value: string) => {
      reply.contentType = value;
      return reply;
    }),
    send: vi.fn((body?: unknown) => {
      if (body && typeof (body as { destroy?: unknown }).destroy === 'function') opened.push(body as { destroy(): void });
      reply.body = body;
      return reply;
    }),
  };
  return reply;
}

describe('UserWallpaperController', () => {
  const user = { id: 9, isSuperuser: false, permissions: [] } as never;
  const wallpapers = { upload: vi.fn(), remove: vi.fn(), find: vi.fn() };
  const controller = new UserWallpaperController(wallpapers as never);
  let dir: string;
  let file: string;
  const modifiedAt = new Date('2026-12-10T10:00:00.000Z');
  const version = modifiedAt.getTime() + 123;

  beforeEach(async () => {
    vi.resetAllMocks();
    dir = await mkdtemp(join(tmpdir(), 'wallpaper-ctl-'));
    file = join(dir, 'wallpaper.webp');
    await writeFile(file, 'webp-bytes');
    wallpapers.find.mockResolvedValue({ path: file, version, modifiedAt });
  });

  afterEach(async () => {
    opened.splice(0).forEach((stream) => stream.destroy());
    await rm(dir, { recursive: true, force: true });
  });

  it('reads the signed-in user wallpaper when the id is their own', async () => {
    await controller.getWallpaper(user, 9, fakeReply() as never);
    expect(wallpapers.find).toHaveBeenCalledWith(9);
  });

  it('serves a versioned request with a year of private cache', async () => {
    const reply = fakeReply();

    await controller.getWallpaper(user, 9, reply as never, String(version));

    expect(reply.statusCode).toBe(200);
    expect(reply.contentType).toBe('image/webp');
    expect(reply.headers).toEqual({
      ETag: `"${version}"`,
      'Last-Modified': modifiedAt.toUTCString(),
      'Cache-Control': 'private, max-age=31536000, immutable',
    });
    expect(reply.body).toBeDefined();
  });

  it('asks the browser to revalidate an unversioned or stale request', async () => {
    const reply = fakeReply();
    await controller.getWallpaper(user, 9, reply as never, '1');
    expect(reply.headers['Cache-Control']).toBe('private, no-cache');
  });

  it('answers 304 to a matching ETag or a fresh If-Modified-Since', async () => {
    const byTag = fakeReply();
    await controller.getWallpaper(user, 9, byTag as never, undefined, `"${version}"`);
    expect(byTag.statusCode).toBe(304);

    const byDate = fakeReply();
    await controller.getWallpaper(user, 9, byDate as never, undefined, undefined, modifiedAt.toUTCString());
    expect(byDate.statusCode).toBe(304);

    const stale = fakeReply();
    await controller.getWallpaper(user, 9, stale as never, undefined, '"1"');
    expect(stale.statusCode).toBe(200);
  });

  it('refuses another user id, even an admin asking, without touching the disk', async () => {
    const admin = { id: 1, isSuperuser: true, permissions: [] } as never;

    await expect(controller.getWallpaper(admin, 9, fakeReply() as never)).rejects.toBeInstanceOf(ForbiddenException);
    expect(wallpapers.find).not.toHaveBeenCalled();
  });

  it('throttles uploads to six a minute', () => {
    expect(WALLPAPER_UPLOAD_THROTTLE).toEqual({ default: { limit: 6, ttl: 60_000 } });
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', UserWallpaperController.prototype.uploadMyWallpaper)).toBe(6);
    expect(Reflect.getMetadata('THROTTLER:TTLdefault', UserWallpaperController.prototype.uploadMyWallpaper)).toBe(60_000);
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', UserWallpaperController.prototype.getWallpaper)).toBeUndefined();
  });

  it('answers 404 when the user has none', async () => {
    wallpapers.find.mockResolvedValue(null);
    const reply = fakeReply();

    await controller.getWallpaper(user, 9, reply as never);

    expect(reply.statusCode).toBe(404);
  });

  it('hands the uploaded bytes to the service with a 10 MB limit', async () => {
    const bytes = Buffer.from('picture');
    const file = vi.fn().mockResolvedValue({ toBuffer: vi.fn().mockResolvedValue(bytes) });
    wallpapers.upload.mockResolvedValue({ version: 5 });

    await expect(controller.uploadMyWallpaper(user, { file } as never)).resolves.toEqual({ version: 5 });

    expect(file).toHaveBeenCalledWith({ limits: { fileSize: 10 * 1024 * 1024 } });
    expect(wallpapers.upload).toHaveBeenCalledWith(9, bytes);
  });

  it('turns a multipart size error into a readable 400, and refuses a missing file', async () => {
    const tooLarge = vi.fn().mockResolvedValue({
      toBuffer: vi.fn().mockRejectedValue(Object.assign(new Error('too large'), { code: 'FST_REQ_FILE_TOO_LARGE' })),
    });
    await expect(controller.uploadMyWallpaper(user, { file: tooLarge } as never)).rejects.toThrow('Image exceeds 10 MB limit');

    const none = vi.fn().mockResolvedValue(undefined);
    await expect(controller.uploadMyWallpaper(user, { file: none } as never)).rejects.toBeInstanceOf(BadRequestException);
    expect(wallpapers.upload).not.toHaveBeenCalled();
  });

  it('removes the signed-in user wallpaper', async () => {
    await controller.deleteMyWallpaper(user);
    expect(wallpapers.remove).toHaveBeenCalledWith(9);
  });
});
