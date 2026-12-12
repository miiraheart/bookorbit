import { mkdir, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import sharp from 'sharp';

import { CoverService } from '../cover/cover.service';
import { coverFileName, DISCOVER_COVERS } from './discover-covers';
import { safeCover } from './parsers/goodreads-page-utils';

/**
 * Remote covers fetched once, through the cover service's safe fetch, resized to card size and kept on disk, so
 * Discover never hotlinks a store. A cover that failed is not asked again for a few hours.
 */
@Injectable()
export class DiscoverCoverService {
  private readonly logger = new Logger(DiscoverCoverService.name);
  private readonly dir: string;
  private readonly fetching = new Map<string, Promise<string | null>>();
  private readonly failedUntil = new Map<string, number>();
  /** Swapped in tests. */
  now: () => number = () => Date.now();

  constructor(
    config: ConfigService,
    private readonly covers: CoverService,
  ) {
    this.dir = join(config.get<string>('storage.appDataPath') ?? '/data', 'discover-covers');
  }

  /** The cached file for a cover URL, fetched now if it is not kept yet; null for a foreign host or a failure. */
  async file(rawUrl: string): Promise<string | null> {
    const url = safeCover(rawUrl);
    if (!url) return null;
    const path = join(this.dir, coverFileName(url));
    if (await exists(path)) return path;
    if ((this.failedUntil.get(url) ?? 0) > this.now()) return null;
    const running = this.fetching.get(url);
    if (running) return running;
    const next = this.fetch(url, path).finally(() => this.fetching.delete(url));
    this.fetching.set(url, next);
    return next;
  }

  private async fetch(url: string, path: string): Promise<string | null> {
    try {
      const { buffer } = await this.covers.proxyImage(url);
      const resized = await sharp(buffer)
        .resize({ width: DISCOVER_COVERS.width, withoutEnlargement: true })
        .webp({ quality: DISCOVER_COVERS.quality })
        .toBuffer();
      await mkdir(this.dir, { recursive: true });
      const partial = `${path}.${process.pid}.part`;
      await writeFile(partial, resized);
      await rename(partial, path);
      return path;
    } catch (err) {
      this.failedUntil.set(url, this.now() + DISCOVER_COVERS.failureTtlMs);
      this.logger.warn(`[discover.cover] [fail] host=${new URL(url).hostname} - ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}
