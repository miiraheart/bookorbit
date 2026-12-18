import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, readFile, rename, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { EpubMediaOverlayPlaylistItem } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { audioToolsConfig, storageConfig } from '../../config/config';
import { EpubService } from '../reader/epub/epub.service';
import { fragmentIdOf } from './words-fragment';
import { WordsRepository } from './words.repository';

const PAD_SECONDS = 0.15;
const MAX_CLIP_SECONDS = 30;
const CLIP_TIMEOUT_MS = 60_000;
const MAX_CLIP_BYTES = 2 * 1024 * 1024;
/** Cuts at once, server wide: each starts ffmpeg on a chapter's audio. Others wait their turn. */
export const MAX_PARALLEL_CUTS = 2;
/** MP4 audio keeps its index at the end of the file, so ffmpeg must be able to seek: it is read from a file, not a pipe. */
const SEEK_NEEDED = new Set(['.m4a', '.m4b', '.mp4', '.aac']);

export interface SentenceClip {
  audioHref: string;
  begin: number;
  end: number;
}

/** The narration clip of a sentence: its own item, padded a little, never longer than 30 s. */
export function clipFor(items: readonly EpubMediaOverlayPlaylistItem[], fragment: string): SentenceClip | null {
  const id = fragmentIdOf(fragment);
  if (!id) return null;
  const item = items.find((candidate) => candidate.textFragment === id);
  if (!item || item.clipEndSeconds === null) return null;
  const begin = Math.max(0, item.clipBeginSeconds - PAD_SECONDS);
  const end = Math.min(item.clipEndSeconds + PAD_SECONDS, begin + MAX_CLIP_SECONDS);
  return end > begin ? { audioHref: item.audioHref, begin, end } : null;
}

export function ffmpegClipArgs(clip: SentenceClip, input: string): string[] {
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-ss',
    clip.begin.toFixed(3),
    '-t',
    (clip.end - clip.begin).toFixed(3),
    '-i',
    input,
    '-vn',
    '-ac',
    '1',
    '-ar',
    '44100',
    '-b:a',
    '64k',
    '-f',
    'mp3',
    'pipe:1',
  ];
}

/**
 * Cuts the narrated sentence a word was saved in, from the read-along EPUB's own audio, as a short
 * mp3 for the popup's Play button. Clips are cut once, a few at a time, and kept on disk until
 * nobody played them for a while (the words upkeep clears them).
 */
@Injectable()
export class WordsAudioService {
  private readonly logger = new Logger(WordsAudioService.name);
  private readonly inFlight = new Map<string, Promise<Buffer | null>>();
  private running = 0;
  private readonly waiting: (() => void)[] = [];
  /** Replaced in tests. */
  runFfmpeg = (args: string[], input: Readable | null): Promise<Buffer> => this.spawnFfmpeg(args, input);

  constructor(
    private readonly repo: WordsRepository,
    private readonly epub: EpubService,
    @Inject(audioToolsConfig.KEY) private readonly tools: ConfigType<typeof audioToolsConfig>,
    @Inject(storageConfig.KEY) private readonly storage: ConfigType<typeof storageConfig>,
  ) {}

  /** The clip of a saved occurrence; null when its book has no narration for that sentence. */
  async occurrenceClip(user: RequestUser, occurrenceId: number): Promise<Buffer | null> {
    const occurrence = await this.repo.findOccurrence(user.id, occurrenceId);
    if (!occurrence) throw new NotFoundException(`Occurrence ${occurrenceId} not found`);
    if (!occurrence.fragment || occurrence.bookFileId === null) return null;
    return this.sentenceClip(user, occurrence.bookId, occurrence.bookFileId, occurrence.fragment);
  }

  async sentenceClip(user: RequestUser, bookId: number, fileId: number, fragment: string): Promise<Buffer | null> {
    const playlist = await this.epub.getMediaOverlayPlaylist(bookId, fileId, user);
    const clip = clipFor(playlist.items, fragment);
    if (!clip) return null;

    const dir = this.clipDir();
    const name = createHash('sha256')
      .update(JSON.stringify({ fileId, ...clip }))
      .digest('hex')
      .slice(0, 40);
    const path = join(dir, `${name}.mp3`);
    const kept = await readFile(path).catch(() => null);
    if (kept) {
      // Played now: the sweep keeps clips by when they were last played.
      const now = new Date();
      await utimes(path, now, now).catch(() => undefined);
      return kept;
    }
    const pending = this.inFlight.get(path);
    if (pending) return pending;
    const cutting = this.inTurn(() => this.cutAndKeep(user, bookId, fileId, clip, path)).finally(() => this.inFlight.delete(path));
    this.inFlight.set(path, cutting);
    return cutting;
  }

  /** Removes clips not played since `before`. Returns how many. */
  async sweepClips(before: Date): Promise<number> {
    const dir = this.clipDir();
    const names = await readdir(dir).catch(() => [] as string[]);
    let removed = 0;
    for (const name of names) {
      const path = join(dir, name);
      const info = await stat(path).catch(() => null);
      if (!info?.isFile() || info.mtime >= before) continue;
      await unlink(path).catch(() => undefined);
      removed += 1;
    }
    return removed;
  }

  private clipDir(): string {
    return join(this.storage.appDataPath, 'words-audio');
  }

  private async inTurn<T>(work: () => Promise<T>): Promise<T> {
    if (this.running >= MAX_PARALLEL_CUTS) await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.running += 1;
    try {
      return await work();
    } finally {
      this.running -= 1;
      this.waiting.shift()?.();
    }
  }

  private async cutAndKeep(user: RequestUser, bookId: number, fileId: number, clip: SentenceClip, path: string): Promise<Buffer | null> {
    const startedAt = Date.now();
    const dir = this.clipDir();
    const spool = SEEK_NEEDED.has(extname(clip.audioHref).toLowerCase()) ? join(dir, `${randomUUID()}.source`) : null;
    const part = `${path}.${randomUUID()}.part`;
    try {
      await mkdir(dir, { recursive: true });
      const source = await this.epub.streamMediaOverlayFile(bookId, clip.audioHref, fileId, undefined, user);
      const input = Buffer.isBuffer(source.body) ? Readable.from([source.body]) : (source.body as Readable);
      if (spool) await pipeline(input, createWriteStream(spool));
      const mp3 = await this.runFfmpeg(ffmpegClipArgs(clip, spool ?? 'pipe:0'), spool ? null : input);
      await writeFile(part, mp3);
      await rename(part, path);
      this.logger.log(
        `[words.audio] [end] fileId=${fileId} seconds=${(clip.end - clip.begin).toFixed(1)} bytes=${mp3.length} durationMs=${Date.now() - startedAt} - clip cut`,
      );
      return mp3;
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      this.logger.warn(
        `[words.audio] [fail] fileId=${fileId} durationMs=${Date.now() - startedAt} errorClass=${err.name} error="${sanitizeLogValue(err.message)}" - could not cut a clip`,
      );
      await unlink(part).catch(() => undefined);
      return null;
    } finally {
      if (spool) await unlink(spool).catch(() => undefined);
    }
  }

  private spawnFfmpeg(args: string[], input: Readable | null): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.tools.ffmpegPath, args, { stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
      const chunks: Buffer[] = [];
      let size = 0;
      let stderr = '';
      const { stdout, stderr: errors } = child;
      if (!stdout || !errors) {
        child.kill('SIGKILL');
        reject(new Error('ffmpeg started without its output pipes'));
        return;
      }
      const timer = setTimeout(() => child.kill('SIGKILL'), CLIP_TIMEOUT_MS);
      stdout.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_CLIP_BYTES) child.kill('SIGKILL');
        else chunks.push(chunk);
      });
      errors.on('data', (chunk: Buffer) => (stderr = (stderr + chunk.toString()).slice(-2000)));
      // ffmpeg closes its input once it has the clip; the rest of the file is not needed.
      if (input && child.stdin) {
        child.stdin.on('error', () => undefined);
        input.on('error', () => child.kill('SIGKILL'));
        input.pipe(child.stdin);
      }
      child.on('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        input?.destroy();
        if (code === 0 && size > 0 && size <= MAX_CLIP_BYTES) resolve(Buffer.concat(chunks));
        else reject(new Error(`ffmpeg exited ${code}: ${stderr.trim().slice(0, 300)}`));
      });
    });
  }
}
