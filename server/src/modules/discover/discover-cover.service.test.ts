import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ConfigService } from '@nestjs/config';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

import type { CoverService } from '../cover/cover.service';
import { DiscoverCoverService } from './discover-cover.service';
import { localCover } from './discover-covers';

const COVER = 'https://i.gr-assets.com/images/S/compressed.photo.goodreads.com/books/1/1._SY475_.jpg';

async function setup(answer: () => Promise<{ buffer: Buffer; contentType: string }>) {
  const dir = await mkdtemp(join(tmpdir(), 'discover-covers-'));
  const covers = { proxyImage: vi.fn(answer) };
  const config = { get: () => dir } as unknown as ConfigService;
  return { service: new DiscoverCoverService(config, covers as unknown as CoverService), covers, dir };
}

describe('Discover covers', () => {
  it("points a known store's cover at BookOrbit's cached copy, and shows no cover for any other host", () => {
    expect(localCover(COVER)).toBe(`/api/v1/discover/cover?u=${encodeURIComponent(COVER)}`);
    expect(localCover('https://evil.example.com/a.jpg')).toBeNull();
    expect(localCover(null)).toBeNull();
  });

  it('fetches a cover once, keeps it resized at card size, and serves the kept file after', async () => {
    const big = await sharp({ create: { width: 1200, height: 1800, channels: 3, background: '#336699' } })
      .jpeg()
      .toBuffer();
    const { service, covers } = await setup(() => Promise.resolve({ buffer: big, contentType: 'image/jpeg' }));
    const [first, again] = await Promise.all([service.file(COVER), service.file(COVER)]);
    expect(first).toBe(again);
    expect(await service.file(COVER)).toBe(first);
    expect(covers.proxyImage).toHaveBeenCalledTimes(1);
    expect(await sharp(await readFile(first!)).metadata()).toMatchObject({ format: 'webp', width: 480, height: 720 });
    expect(await service.file('https://evil.example.com/a.jpg')).toBeNull();
  });

  it('does not ask again for a cover that failed, for a few hours', async () => {
    const { service, covers } = await setup(() => Promise.reject(new Error('HTTP 404')));
    let clock = 0;
    service.now = () => clock;
    expect(await service.file(COVER)).toBeNull();
    expect(await service.file(COVER)).toBeNull();
    expect(covers.proxyImage).toHaveBeenCalledTimes(1);
    clock += 6 * 60 * 60 * 1000 + 1;
    await service.file(COVER);
    expect(covers.proxyImage).toHaveBeenCalledTimes(2);
  });
});
