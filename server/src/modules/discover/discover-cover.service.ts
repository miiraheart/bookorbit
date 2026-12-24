import { mkdir, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import sharp from 'sharp';

import { CoverService } from '../cover/cover.service';
import { DiscoverListsRepository } from './discover-lists.repository';
import { DiscoverRepository } from './discover.repository';
import { coverFileName, DISCOVER_COVERS } from './discover-covers';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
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
    private readonly items: DiscoverRepository,
    private readonly lists: DiscoverListsRepository,
  ) {
    this.dir = join(config.get<string>('storage.appDataPath') ?? '/data', 'discover-covers');
  }

  /**
   * The cached file for a cover URL, fetched now if it is not kept yet; null for a foreign host, a cover no stored
   * book or list shows (so a reader cannot make the server fetch and keep any image), or a failure.
   */
  async file(rawUrl: string): Promise<string | null> {
    const url = safeCover(rawUrl);
    if (!url) return null;
    const path = join(this.dir, coverFileName(url));
    if (await exists(path)) return path;
    if ((this.failedUntil.get(url) ?? 0) > this.now()) return null;
    const running = this.fetching.get(url);
    if (running) return running;
    if (!(await this.items.knowsCover(url)) && !(await this.lists.knowsCover(url))) return null;
    const next = this.fetch(url, path).finally(() => this.fetching.delete(url));
    this.fetching.set(url, next);
    return next;
  }

  /**
   * Removes the kept covers no stored book or list shows any more, and half-written files left by a crash. A file
   * younger than a day stays, so a page painted from a browser's cache still finds its covers.
   */
  async prune(inUse: Iterable<string>): Promise<CoverPrune> {
    const started = this.now();
    const keep = new Set<string>();
    for (const raw of inUse) {
      const url = safeCover(raw);
      if (url) keep.add(coverFileName(url));
    }
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch {
      return { kept: 0, removed: 0 };
    }
    this.logger.log(`[discover.cover_prune] [start] files=${names.length} inUse=${keep.size} - prune started`);
    const result: CoverPrune = { kept: 0, removed: 0 };
    try {
      for (const name of names) {
        if (keep.has(name) || !(name.endsWith('.webp') || name.endsWith('.part'))) {
          result.kept += 1;
          continue;
        }
        const path = join(this.dir, name);
        const info = await stat(path).catch(() => null);
        if (!info?.isFile() || started - info.mtimeMs < DISCOVER_COVERS.pruneGraceMs) {
          result.kept += 1;
          continue;
        }
        await unlink(path).catch(() => undefined);
        result.removed += 1;
      }
    } catch (err) {
      this.logger.warn(
        `[discover.cover_prune] [fail] durationMs=${this.now() - started} removed=${result.removed} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - prune failed`,
      );
      throw err;
    }
    this.logger.log(`[discover.cover_prune] [end] durationMs=${this.now() - started} kept=${result.kept} removed=${result.removed} - prune finished`);
    return result;
  }

  /** A failed cover is not asked again for a few hours; the list keeps only live entries, at most a few thousand. */
  private rememberFailure(url: string): void {
    const now = this.now();
    if (this.failedUntil.size >= DISCOVER_COVERS.maxFailuresKept) {
      for (const [kept, until] of this.failedUntil) if (until <= now) this.failedUntil.delete(kept);
      while (this.failedUntil.size >= DISCOVER_COVERS.maxFailuresKept) this.failedUntil.delete(this.failedUntil.keys().next().value!);
    }
    this.failedUntil.set(url, now + DISCOVER_COVERS.failureTtlMs);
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
      this.rememberFailure(url);
      this.logger.warn(`[discover.cover] [fail] host=${new URL(url).hostname} - ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }
}

/** What a prune did: files kept, removed, and how long it took. */
export interface CoverPrune {
  kept: number;
  removed: number;
}

async function exists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}
