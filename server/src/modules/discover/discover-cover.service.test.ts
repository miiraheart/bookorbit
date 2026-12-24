import { mkdir, mkdtemp, readdir, readFile, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ConfigService } from '@nestjs/config';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

import type { CoverService } from '../cover/cover.service';
import { DiscoverCoverService } from './discover-cover.service';
import { coverFileName, localCover } from './discover-covers';

const COVER = 'https://i.gr-assets.com/images/S/compressed.photo.goodreads.com/books/1/1._SY475_.jpg';

async function setup(answer: () => Promise<{ buffer: Buffer; contentType: string }>, known: readonly string[] = [COVER]) {
  const dir = await mkdtemp(join(tmpdir(), 'discover-covers-'));
  const covers = { proxyImage: vi.fn(answer) };
  const config = { get: () => dir } as unknown as ConfigService;
  const store = { knowsCover: vi.fn((url: string) => Promise.resolve(known.includes(url))) };
  const service = new DiscoverCoverService(
    config,
    covers as unknown as CoverService,
    store as never,
    { knowsCover: () => Promise.resolve(false) } as never,
  );
  return { service, covers, dir };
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

  it('removes the kept covers nothing shows any more and old half-written files, keeping those in use and any from the last day', async () => {
    const { service, dir: root } = await setup(() => Promise.reject(new Error('unused')));
    const dir = join(root, 'discover-covers');
    await mkdir(dir);
    const OTHER = 'https://i.gr-assets.com/images/S/compressed.photo.goodreads.com/books/2/2._SY475_.jpg';
    const NEW = 'https://i.gr-assets.com/images/S/compressed.photo.goodreads.com/books/3/3._SY475_.jpg';
    const day = 24 * 60 * 60 * 1000;
    service.now = () => Date.now();
    const old = new Date(Date.now() - 2 * day);
    for (const name of [coverFileName(COVER), coverFileName(OTHER), `${coverFileName(OTHER)}.123.part`, 'notes.txt']) {
      await writeFile(join(dir, name), 'x');
      await utimes(join(dir, name), old, old);
    }
    await writeFile(join(dir, coverFileName(NEW)), 'x');
    expect(await service.prune([COVER, 'https://evil.example.com/a.jpg'])).toEqual({ kept: 3, removed: 2 });
    expect((await readdir(dir)).sort()).toEqual([coverFileName(COVER), coverFileName(NEW), 'notes.txt'].sort());
  });

  it('prunes nothing when no cover was ever kept', async () => {
    const { service, dir } = await setup(() => Promise.reject(new Error('unused')));
    const missing = new DiscoverCoverService(
      { get: () => join(dir, 'nowhere') } as unknown as ConfigService,
      {} as CoverService,
      {} as never,
      {} as never,
    );
    expect(await missing.prune([COVER])).toEqual({ kept: 0, removed: 0 });
    expect(service).toBeDefined();
  });

  it('fetches only covers a stored book or list shows, so no reader can make the server fetch and keep any image', async () => {
    const { service, covers } = await setup(() => Promise.reject(new Error('unused')), []);
    expect(await service.file(`${COVER}?x=1`)).toBeNull();
    expect(covers.proxyImage).not.toHaveBeenCalled();
  });

  it('keeps a BnF announcement cover on BookOrbit too, never hotlinked', () => {
    const bnf =
      'https://nouveautes-editeurs.bnf.fr/image.html?app=NE&idImage=1350723&maxlargeur=200&maxhauteur=360&couverture=1&type=thumbnaildetail&typeDoc=4';
    expect(localCover(bnf)).toBe(`/api/v1/discover/cover?u=${encodeURIComponent(bnf)}`);
  });
});
