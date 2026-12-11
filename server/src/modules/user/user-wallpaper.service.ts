import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { mkdir, rename, stat, unlink, writeFile } from 'fs/promises';
import { join } from 'path';
import sharp from 'sharp';

export const MAX_USER_WALLPAPER_BYTES = 10 * 1024 * 1024;
export const WALLPAPER_MAX_EDGE_PX = 3840;
export const WALLPAPER_MAX_INPUT_PIXELS = 40_000_000;
const WALLPAPER_QUALITY = 82;
const DECODABLE_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'avif', 'heif', 'tiff']);

export interface StoredWallpaper {
  path: string;
  version: number;
  modifiedAt: Date;
}

@Injectable()
export class UserWallpaperService {
  private readonly logger = new Logger(UserWallpaperService.name);
  private readonly appDataPath: string;

  constructor(config: ConfigService) {
    this.appDataPath = config.get<string>('storage.appDataPath')!;
  }

  async upload(userId: number, bytes: Buffer): Promise<{ version: number }> {
    if (bytes.length === 0) throw new BadRequestException('File is empty');
    if (bytes.length > MAX_USER_WALLPAPER_BYTES) throw new BadRequestException('Image exceeds 10 MB limit');

    const encoded = await this.normalize(bytes);
    const path = this.wallpaperPath(userId);
    const partial = `${path}.${randomUUID()}.partial`;
    await mkdir(this.userDir(userId), { recursive: true });
    try {
      await writeFile(partial, encoded);
      await rename(partial, path);
    } catch (error) {
      await unlink(partial).catch(() => undefined);
      throw error;
    }

    const stored = await this.find(userId);
    if (!stored) throw new BadRequestException('Wallpaper could not be stored');
    return { version: stored.version };
  }

  async remove(userId: number): Promise<void> {
    await unlink(this.wallpaperPath(userId)).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') this.logger.warn(`Failed to delete wallpaper for userId=${userId}: ${err.message}`);
    });
  }

  async find(userId: number): Promise<StoredWallpaper | null> {
    const path = this.wallpaperPath(userId);
    try {
      const { mtimeMs, mtime } = await stat(path);
      return { path, version: Math.floor(mtimeMs), modifiedAt: mtime };
    } catch {
      return null;
    }
  }

  private async normalize(bytes: Buffer): Promise<Buffer> {
    let format: string | undefined;
    try {
      format = (await sharp(bytes, { limitInputPixels: WALLPAPER_MAX_INPUT_PIXELS }).metadata()).format;
    } catch {
      throw new BadRequestException('Invalid image file');
    }
    if (!format || !DECODABLE_FORMATS.has(format)) throw new BadRequestException('Unsupported image format');

    try {
      return await sharp(bytes, { limitInputPixels: WALLPAPER_MAX_INPUT_PIXELS })
        .rotate()
        .resize({ width: WALLPAPER_MAX_EDGE_PX, height: WALLPAPER_MAX_EDGE_PX, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: WALLPAPER_QUALITY })
        .toBuffer();
    } catch {
      throw new BadRequestException('Invalid image file');
    }
  }

  private userDir(userId: number): string {
    return join(this.appDataPath, 'users', String(userId));
  }

  private wallpaperPath(userId: number): string {
    return join(this.userDir(userId), 'wallpaper.webp');
  }
}
