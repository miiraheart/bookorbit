import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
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

export function ffmpegClipArgs(clip: SentenceClip): string[] {
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-ss',
    clip.begin.toFixed(3),
    '-t',
    (clip.end - clip.begin).toFixed(3),
    '-i',
    'pipe:0',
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
 * mp3 for the popup's Play button and the Anki card. Clips are cut once and kept on disk.
 */
@Injectable()
export class WordsAudioService {
  private readonly logger = new Logger(WordsAudioService.name);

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

    const dir = join(this.storage.appDataPath, 'words-audio');
    const name = createHash('sha256')
      .update(JSON.stringify({ fileId, ...clip }))
      .digest('hex')
      .slice(0, 40);
    const path = join(dir, `${name}.mp3`);
    const kept = await readFile(path).catch(() => null);
    if (kept) return kept;

    const startedAt = Date.now();
    try {
      const source = await this.epub.streamMediaOverlayFile(bookId, clip.audioHref, fileId, undefined, user);
      const input = Buffer.isBuffer(source.body) ? Readable.from([source.body]) : (source.body as Readable);
      const mp3 = await this.cut(input, clip);
      await mkdir(dir, { recursive: true });
      await writeFile(`${path}.part`, mp3);
      await rename(`${path}.part`, path);
      this.logger.log(
        `[words.audio] [end] fileId=${fileId} seconds=${(clip.end - clip.begin).toFixed(1)} bytes=${mp3.length} durationMs=${Date.now() - startedAt} - clip cut`,
      );
      return mp3;
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      this.logger.warn(
        `[words.audio] [fail] fileId=${fileId} errorClass=${err.name} error="${sanitizeLogValue(err.message)}" - could not cut a clip`,
      );
      return null;
    }
  }

  private cut(input: Readable, clip: SentenceClip): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.tools.ffmpegPath, ffmpegClipArgs(clip), { stdio: ['pipe', 'pipe', 'pipe'] });
      const chunks: Buffer[] = [];
      let size = 0;
      let stderr = '';
      const timer = setTimeout(() => child.kill('SIGKILL'), CLIP_TIMEOUT_MS);
      child.stdout.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_CLIP_BYTES) child.kill('SIGKILL');
        else chunks.push(chunk);
      });
      child.stderr.on('data', (chunk: Buffer) => (stderr = (stderr + chunk.toString()).slice(-2000)));
      // ffmpeg closes its input once it has the clip; the rest of the file is not needed.
      child.stdin.on('error', () => undefined);
      input.on('error', () => child.kill('SIGKILL'));
      input.pipe(child.stdin);
      child.on('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        input.destroy();
        if (code === 0 && size > 0 && size <= MAX_CLIP_BYTES) resolve(Buffer.concat(chunks));
        else reject(new Error(`ffmpeg exited ${code}: ${stderr.trim().slice(0, 300)}`));
      });
    });
  }
}
