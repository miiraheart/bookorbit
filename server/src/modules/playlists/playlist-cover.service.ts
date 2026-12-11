import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { mkdir, rename, stat, unlink, writeFile } from 'fs/promises';
import { join } from 'path';

import { encodeUploadedPicture } from '../../common/utils/uploaded-picture';

export const MAX_PLAYLIST_COVER_BYTES = 10 * 1024 * 1024;
const COVER_MAX_EDGE_PX = 1200;
const COVER_QUALITY = 84;

/** An uploaded playlist cover: one WebP per playlist beside the user's avatar and wallpaper. */
@Injectable()
export class PlaylistCoverService {
  private readonly logger = new Logger(PlaylistCoverService.name);
  private readonly appDataPath: string;

  constructor(config: ConfigService) {
    this.appDataPath = config.get<string>('storage.appDataPath')!;
  }

  async save(userId: number, playlistId: number, bytes: Buffer): Promise<number> {
    if (bytes.length === 0) throw new BadRequestException('File is empty');
    if (bytes.length > MAX_PLAYLIST_COVER_BYTES) throw new BadRequestException('Image exceeds 10 MB limit');
    const encoded = await encodeUploadedPicture(bytes, { maxEdge: COVER_MAX_EDGE_PX, quality: COVER_QUALITY });
    const path = this.path(userId, playlistId);
    const partial = `${path}.${randomUUID()}.partial`;
    await mkdir(this.dir(userId), { recursive: true });
    try {
      await writeFile(partial, encoded);
      await rename(partial, path);
    } catch (error) {
      await unlink(partial).catch(() => undefined);
      throw error;
    }
    const { mtimeMs } = await stat(path);
    return Math.floor(mtimeMs / 1000);
  }

  async remove(userId: number, playlistId: number): Promise<void> {
    await unlink(this.path(userId, playlistId)).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') this.logger.warn(`Failed to delete cover of playlistId=${playlistId}: ${err.message}`);
    });
  }

  async find(userId: number, playlistId: number): Promise<{ path: string; modifiedAt: Date } | null> {
    const path = this.path(userId, playlistId);
    try {
      return { path, modifiedAt: (await stat(path)).mtime };
    } catch {
      return null;
    }
  }

  private dir(userId: number): string {
    return join(this.appDataPath, 'users', String(userId), 'playlists');
  }

  private path(userId: number, playlistId: number): string {
    return join(this.dir(userId), `${playlistId}.webp`);
  }
}
