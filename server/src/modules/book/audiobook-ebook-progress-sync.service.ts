import { Injectable, Logger } from '@nestjs/common';
import { stat } from 'fs/promises';

import type { EpubMediaOverlayPlaylist, EpubMediaOverlayPlaylistItem, ReadingPositionHalf } from '@bookorbit/types';
import { isAudioFormat } from '@bookorbit/types';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { PositionConverterService } from '../position-converter/position-converter.service';
import { buildEpubMediaOverlayPlaylistFromFile } from '../reader/epub/epub-media-overlay';
import {
  buildAudioTimeline,
  locateItemByNarratedSeconds,
  narratedSecondsToTimelineSeconds,
  readAloudDurationsMatch,
  timelineSecondsToNarratedSeconds,
  type AudioTimeline,
} from '../reader/epub/epub-media-overlay-timeline';
import { BookRepository } from './book.repository';
import {
  backMoveTolerance,
  isStaleBackMove,
  progressRowMoved,
  progressStampsOf,
  refusesStaleBackMove,
  storedAudioPosition,
  storedHalfPosition,
  UNKNOWN_WRITER,
  type IncomingPosition,
  type ProgressWriter,
  type StoredPosition,
} from '../../common/utils/progress-guard.utils';

const EVENT = 'book.audio_ebook_progress_sync';
const REVERSE_EVENT = 'book.ebook_audio_progress_sync';
const NARRATION_EVENT = 'book.narration_marker_advance';
const CHOSEN_EVENT = 'book.chosen_position_place';
// About a page of narration at normal speed: a page on a phone or an e-reader reads aloud in one to
// one and a half minutes, so a page start further back than this is a page the reader went back to.
const NARRATION_PAGE_SECONDS = 120;
const PLAYLIST_CACHE_MAX = 12;

type SyncFilesResult = NonNullable<Awaited<ReturnType<BookRepository['findAudioEbookProgressSyncFiles']>>>;
type SyncFile = SyncFilesResult['files'][number];

type PlaylistCacheEntry = {
  absolutePath: string;
  mtimeMs: number;
  playlist: EpubMediaOverlayPlaylist;
  lastAccessed: number;
};

type SyncResolution = {
  targets: EpubProgressResolution[];
};

type EpubProgressResolution = {
  targetFile: SyncFile;
  cfi: string;
  koreaderProgress: string | null;
  percentage: number;
  positionSeconds: number | null;
  mediaOverlayFragment: string | null;
  mediaOverlaySectionIndex: number | null;
};

/** An EPUB position placed on the read-along file's narration timeline. */
type EbookOverlayPosition = {
  ebookFile: SyncFile;
  overlaySourceFile: SyncFile;
  playlist: EpubMediaOverlayPlaylist;
  overlayDurationSeconds: number;
  overlaySeconds: number;
  audioFiles: SyncFile[];
  audioTotalSeconds: number | null;
  siblingEpubFiles: SyncFile[];
};

export type AudioPosition = {
  currentFileId: number;
  positionSeconds: number;
  percentage: number;
};

/** From here on a narration is over, whatever text follows the last sentence read aloud. */
export const NARRATION_END_PERCENT = 99.5;

type StoredProgressRow = NonNullable<Awaited<ReturnType<BookRepository['findProgress']>>>;

export interface ChosenTextPlace {
  fileId: number;
  percentage: number;
  cfi: string | null;
  koreaderProgress: string | null;
  narration: { percentage: number; positionSeconds: number; mediaOverlayFragment: string; mediaOverlaySectionIndex: number } | null;
}

/** Where a chosen position puts each half of a book, and the halves it has no place for. */
export interface ChosenPlaces {
  texts: ChosenTextPlace[];
  audio: AudioPosition | null;
  left: ReadingPositionHalf[];
}

@Injectable()
export class AudiobookEbookProgressSyncService {
  private readonly logger = new Logger(AudiobookEbookProgressSyncService.name);
  private readonly playlistCache = new Map<number, PlaylistCacheEntry>();
  private readonly timelines = new WeakMap<EpubMediaOverlayPlaylist, AudioTimeline | null>();

  constructor(
    private readonly bookRepo: BookRepository,
    private readonly positionConverter: PositionConverterService,
  ) {}

  async syncFromAudioProgress(params: {
    userId: number;
    bookId: number;
    currentFileId: number;
    positionSeconds: number;
    percentage: number;
    syncKobo: boolean;
    sourceUpdatedAt?: Date;
    writer?: ProgressWriter;
  }): Promise<boolean> {
    const startedAt = Date.now();
    try {
      if ((await this.bookRepo.findReadAloudSyncMode(params.userId, params.bookId)) === 'disabled') return false;

      const resolution = await this.resolveProgress(params);
      if (!resolution) return false;

      const sourceUpdatedAt = params.sourceUpdatedAt ?? new Date();
      const writer = params.writer ?? UNKNOWN_WRITER;
      const acceptedTargets: EpubProgressResolution[] = [];
      for (const target of resolution.targets) {
        if (await this.copyToEpub(params.userId, params.bookId, target, sourceUpdatedAt, writer, 'audio_to_ebook', startedAt)) {
          acceptedTargets.push(target);
        }
      }

      if (acceptedTargets.length === 0) return false;

      if (params.syncKobo) {
        const target = acceptedTargets[0]!;
        await this.bookRepo.syncKoboReadingStateFromProgress(params.userId, target.targetFile.id, target.percentage, null, null, null, null);
      }

      return true;
    } catch (error: unknown) {
      const errorClass = error instanceof Error ? error.constructor.name : 'UnknownError';
      const errorMessage = sanitizeLogValue(error instanceof Error ? error.message : String(error));
      this.logger.warn(
        `[${EVENT}] [fail] userId=${params.userId} bookId=${params.bookId} currentFileId=${params.currentFileId} durationMs=${
          Date.now() - startedAt
        } errorClass=${errorClass} error="${errorMessage}" - audiobook to ebook progress sync failed`,
      );
      return false;
    }
  }

  async syncFromEbookProgress(params: {
    userId: number;
    bookId: number;
    bookFileId: number;
    percentage: number;
    cfi?: string | null;
    koreaderProgress?: string | null;
    positionSeconds?: number | null;
    mediaOverlayFragment?: string | null;
    mediaOverlaySectionIndex?: number | null;
    sourceUpdatedAt?: Date;
    syncSiblingEpubs?: boolean;
    writer?: ProgressWriter;
  }): Promise<boolean> {
    const startedAt = Date.now();
    try {
      if ((await this.bookRepo.findReadAloudSyncMode(params.userId, params.bookId)) === 'disabled') return false;

      const syncSiblingEpubs = params.syncSiblingEpubs !== false;
      const position = await this.resolveEbookOverlayPosition(params, syncSiblingEpubs);
      if (!position) return false;

      const sourceUpdatedAt = params.sourceUpdatedAt ?? new Date();
      const writer = params.writer ?? UNKNOWN_WRITER;
      const audio = this.mapOverlayPositionToAudio(position);
      if (audio && !(await this.copyToAudio(params.userId, params.bookId, audio, position, sourceUpdatedAt, writer, startedAt))) return false;
      if (!syncSiblingEpubs) return audio !== null;

      let siblingSynced = false;
      for (const target of await this.resolveSiblingEpubTargets(position, this.clampPercentage(params.percentage))) {
        const accepted = await this.copyToEpub(params.userId, params.bookId, target, sourceUpdatedAt, writer, 'ebook_to_sibling', startedAt);
        siblingSynced ||= accepted;
      }
      return audio !== null || siblingSynced;
    } catch (error: unknown) {
      const errorClass = error instanceof Error ? error.constructor.name : 'UnknownError';
      const errorMessage = sanitizeLogValue(error instanceof Error ? error.message : String(error));
      this.logger.warn(
        `[${REVERSE_EVENT}] [fail] userId=${params.userId} bookId=${params.bookId} bookFileId=${params.bookFileId} durationMs=${
          Date.now() - startedAt
        } errorClass=${errorClass} error="${errorMessage}" - ebook to audiobook progress sync failed`,
      );
      return false;
    }
  }

  /**
   * Moves a read-along file's narration marker to a newer text position, so listening resumes on
   * the page a reader last reached on any device. Forward always. Back only to a page well behind
   * it: a page usually starts behind the sentence being narrated on it, and turning to that page
   * must not replay what was already heard, but a reader who went back chapters or pages takes the
   * narration along. A file never narrated has no marker to protect, so its first one is the
   * sentence the reader reached.
   */
  async advanceNarrationToText(params: {
    userId: number;
    bookId: number;
    bookFileId: number;
    percentage: number;
    cfi?: string | null;
    koreaderProgress?: string | null;
    sourceUpdatedAt?: Date;
    writtenBy?: string | null;
  }): Promise<boolean> {
    if (!params.cfi && !params.koreaderProgress) return false;
    const startedAt = Date.now();
    try {
      const syncFiles = await this.bookRepo.findAudioEbookProgressSyncFiles(params.bookId);
      const file = syncFiles?.files.find((candidate) => candidate.id === params.bookFileId);
      if (!file || file.format?.toLowerCase() !== 'epub' || file.mediaOverlayAvailable !== true) return false;

      const sourceUpdatedAt = params.sourceUpdatedAt ?? new Date();
      const progress = await this.bookRepo.findProgress(params.userId, params.bookFileId);
      if (!progress || (progress.narrationUpdatedAt && progress.narrationUpdatedAt.getTime() >= sourceUpdatedAt.getTime())) return false;

      const playlist = await this.getPlaylist(file, params.bookId);
      const nearest = await this.nearestNarratedFragment(file.id, file.id, playlist, params.cfi ?? null, params.koreaderProgress ?? null);
      if (!nearest) return false;
      const reached = playlist.items.findIndex(
        (item) => item.textFragment === nearest.fragment && (nearest.chapterIndex == null || item.sectionIndex === nearest.chapterIndex),
      );
      const item = playlist.items[reached];
      if (!item) return false;
      const marker = this.markerItemIndex(playlist, progress);
      if (marker !== null && reached <= marker && !this.isWellBehind(playlist, reached, marker)) return false;

      return await this.bookRepo.advanceNarrationMarker({
        userId: params.userId,
        fileId: file.id,
        mediaOverlayFragment: this.itemFragment(item),
        mediaOverlaySectionIndex: item.sectionIndex,
        percentage: params.percentage,
        sourceUpdatedAt,
        narrationWrittenBy: params.writtenBy ?? null,
      });
    } catch (error: unknown) {
      const errorClass = error instanceof Error ? error.constructor.name : 'UnknownError';
      const errorMessage = sanitizeLogValue(error instanceof Error ? error.message : String(error));
      this.logger.warn(
        `[${NARRATION_EVENT}] [fail] userId=${params.userId} bookId=${params.bookId} bookFileId=${params.bookFileId} durationMs=${
          Date.now() - startedAt
        } errorClass=${errorClass} error="${errorMessage}" - narration marker advance failed`,
      );
      return false;
    }
  }

  /**
   * Leaves each read-along file's narration marker on its first sentence after a reset, stamped
   * with the reset. A player paused before the reset still holds its old place, and with no marker
   * on the server it had nothing newer to weigh that against: it resumed there and wrote it back,
   * undoing the reset on every device. A newer marker makes it ask first, released builds included.
   */
  async startNarrationAfterReset(params: { userId: number; bookId: number; fileIds?: number[]; resetAt: Date }): Promise<void> {
    const startedAt = Date.now();
    try {
      const syncFiles = await this.bookRepo.findAudioEbookProgressSyncFiles(params.bookId);
      const readAlongs = (syncFiles?.files ?? []).filter(
        (file) =>
          file.format?.toLowerCase() === 'epub' && file.mediaOverlayAvailable === true && (!params.fileIds || params.fileIds.includes(file.id)),
      );
      for (const file of readAlongs) {
        const playlist = await this.getPlaylist(file, params.bookId);
        const first = playlist.items.find((item) => item.textFragment);
        if (!first) continue;
        await this.bookRepo.startNarrationAfterReset({
          userId: params.userId,
          fileId: file.id,
          mediaOverlayFragment: this.itemFragment(first),
          mediaOverlaySectionIndex: first.sectionIndex,
          resetAt: params.resetAt,
        });
      }
    } catch (error: unknown) {
      const errorClass = error instanceof Error ? error.constructor.name : 'UnknownError';
      const errorMessage = sanitizeLogValue(error instanceof Error ? error.message : String(error));
      this.logger.warn(
        `[${NARRATION_EVENT}] [fail] userId=${params.userId} bookId=${params.bookId} durationMs=${
          Date.now() - startedAt
        } errorClass=${errorClass} error="${errorMessage}" - narration marker not placed after reset`,
      );
    }
  }

  /**
   * Finds the place a percentage of one file stands for in every half of the book, without saving
   * any of them. The half that was chosen always gets its place; one that cannot be matched to it
   * is named in `left`. Null when the file cannot hold a position at all.
   */
  async placeChosenPosition(params: { userId: number; bookId: number; bookFileId: number; percentage: number }): Promise<ChosenPlaces | null> {
    const syncFiles = await this.bookRepo.findAudioEbookProgressSyncFiles(params.bookId);
    const file = syncFiles?.files.find((candidate) => candidate.id === params.bookFileId);
    if (!syncFiles || !file) return null;

    const linked = (await this.bookRepo.findReadAloudSyncMode(params.userId, params.bookId)) !== 'disabled';
    const audioFiles = syncFiles.files.filter((candidate) => typeof candidate.format === 'string' && isAudioFormat(candidate.format));
    if (audioFiles.includes(file)) {
      const audio = this.audioPositionAtPercentage(audioFiles, params.percentage);
      if (!audio) return null;
      const texts = linked ? await this.placeTextsFromAudio(params.bookId, audio) : [];
      return { texts, audio, left: this.halvesLeft(syncFiles.files, texts, audio) };
    }

    const place = await this.positionConverter.percentageToPositions({ bookFileId: file.id, percentage: params.percentage });
    const text: ChosenTextPlace = {
      fileId: file.id,
      percentage: params.percentage,
      cfi: place.cfi ?? null,
      koreaderProgress: place.koreaderProgress ?? null,
      narration: null,
    };
    const { siblings, audio } = await this.placeOthersFromText(params.bookId, syncFiles, file, text, linked);
    const texts = [text, ...siblings];
    return { texts, audio, left: this.halvesLeft(syncFiles.files, texts, audio) };
  }

  private async placeTextsFromAudio(bookId: number, audio: AudioPosition): Promise<ChosenTextPlace[]> {
    const startedAt = Date.now();
    try {
      const resolution = await this.resolveProgress({ bookId, ...audio });
      return resolution?.targets.map((target) => this.toChosenText(target)) ?? [];
    } catch (error: unknown) {
      this.logChosenFail(bookId, audio.currentFileId, startedAt, error);
      return [];
    }
  }

  /** Fills in the narration of `text` when its own file holds it, and places the other halves. */
  private async placeOthersFromText(
    bookId: number,
    syncFiles: SyncFilesResult,
    file: SyncFile,
    text: ChosenTextPlace,
    linked: boolean,
  ): Promise<{ siblings: ChosenTextPlace[]; audio: AudioPosition | null }> {
    const nothing = { siblings: [], audio: null };
    const source = file.mediaOverlayAvailable ? file : linked ? this.selectOverlaySourceFile(syncFiles.files, syncFiles.primaryFileId) : null;
    if (!source || file.format?.toLowerCase() !== 'epub') return nothing;
    const startedAt = Date.now();
    try {
      const playlist = await this.getPlaylist(source, bookId);
      if (playlist.items.length === 0 || !this.isPositiveFinite(playlist.durationSeconds)) return nothing;
      const overlaySeconds = await this.resolveOverlaySecondsFromEbookPosition(file, source.id, playlist, text);
      if (overlaySeconds === null) return nothing;

      const item = this.findItemBySeconds(playlist, overlaySeconds);
      if (item?.textFragment && source.id === file.id) {
        text.narration = {
          percentage: text.percentage,
          positionSeconds: overlaySeconds,
          mediaOverlayFragment: this.itemFragment(item),
          mediaOverlaySectionIndex: item.sectionIndex,
        };
      }
      if (!linked) return nothing;

      const audioFiles = syncFiles.files.filter((candidate) => typeof candidate.format === 'string' && isAudioFormat(candidate.format));
      const position: EbookOverlayPosition = {
        ebookFile: file,
        overlaySourceFile: source,
        playlist,
        overlayDurationSeconds: playlist.durationSeconds,
        overlaySeconds,
        audioFiles,
        audioTotalSeconds: this.computeAudioTotalSeconds(audioFiles),
        siblingEpubFiles: syncFiles.files.filter((candidate) => candidate.id !== file.id && candidate.format?.toLowerCase() === 'epub'),
      };
      const audio = this.mapOverlayPositionToAudio(position);
      const siblings = await this.resolveSiblingEpubTargets(position, text.percentage);
      return { siblings: siblings.map((target) => this.toChosenText(target)), audio };
    } catch (error: unknown) {
      this.logChosenFail(bookId, file.id, startedAt, error);
      return nothing;
    }
  }

  private toChosenText(target: EpubProgressResolution): ChosenTextPlace {
    const { positionSeconds, mediaOverlayFragment, mediaOverlaySectionIndex, percentage } = target;
    const marked = positionSeconds !== null && mediaOverlayFragment !== null && mediaOverlaySectionIndex !== null;
    return {
      fileId: target.targetFile.id,
      percentage,
      cfi: target.cfi,
      koreaderProgress: target.koreaderProgress,
      narration: marked ? { percentage, positionSeconds, mediaOverlayFragment, mediaOverlaySectionIndex } : null,
    };
  }

  private audioPositionAtPercentage(audioFiles: SyncFile[], percentage: number): AudioPosition | null {
    const total = this.computeAudioTotalSeconds(audioFiles);
    if (total === null) return null;
    const position = this.audioFilePositionForSeconds(audioFiles, (percentage / 100) * total);
    return position ? { currentFileId: position.file.id, positionSeconds: position.positionSeconds, percentage } : null;
  }

  private halvesLeft(files: SyncFile[], texts: ChosenTextPlace[], audio: AudioPosition | null): ReadingPositionHalf[] {
    const placed = new Set(texts.map((text) => text.fileId));
    const narrated = new Set(texts.filter((text) => text.narration).map((text) => text.fileId));
    const epubs = files.filter((file) => file.format?.toLowerCase() === 'epub');
    const left: ReadingPositionHalf[] = [];
    if (epubs.some((file) => !placed.has(file.id))) left.push('text');
    if (epubs.some((file) => file.mediaOverlayAvailable) && narrated.size === 0) left.push('narration');
    if (!audio && files.some((file) => typeof file.format === 'string' && isAudioFormat(file.format))) left.push('audio');
    return left;
  }

  private logChosenFail(bookId: number, bookFileId: number, startedAt: number, error: unknown): void {
    const errorClass = error instanceof Error ? error.constructor.name : 'UnknownError';
    const errorMessage = sanitizeLogValue(error instanceof Error ? error.message : String(error));
    this.logger.warn(
      `[${CHOSEN_EVENT}] [fail] bookId=${bookId} bookFileId=${bookFileId} durationMs=${
        Date.now() - startedAt
      } errorClass=${errorClass} error="${errorMessage}" - other halves of the book not placed`,
    );
  }

  /**
   * Copies a position into one EPUB, unless it would move either of that file's positions back
   * from a place this writer never reached or saw. The copy lands only on the row it was judged on.
   */
  private async copyToEpub(
    userId: number,
    bookId: number,
    target: EpubProgressResolution,
    sourceUpdatedAt: Date,
    writer: ProgressWriter,
    route: string,
    startedAt: number,
  ): Promise<boolean> {
    const isMarkedRead = () => this.bookRepo.isBookMarkedRead(userId, bookId);
    const context = { userId, bookId, fileId: target.targetFile.id, route, startedAt, isMarkedRead };
    const tolerance = backMoveTolerance(null);
    let stored = await this.bookRepo.findProgress(userId, target.targetFile.id);
    // A write that moved the row between the check and the copy is judged again, once.
    for (let attempt = 0; attempt < 2; attempt++) {
      if (stored) {
        const incoming = { percentage: target.percentage, cfi: target.cfi, tolerance };
        const storedText = await this.judgedPosition(bookId, stored, 'text', incoming, writer);
        if (await refusesStaleBackMove(this.logger, storedText, incoming, writer, { ...context, half: 'text' })) return false;
        const narration = { percentage: target.percentage, tolerance };
        const movesNarration = target.positionSeconds != null;
        if (movesNarration) {
          const storedNarration = await this.judgedPosition(bookId, stored, 'narration', narration, writer);
          if (await refusesStaleBackMove(this.logger, storedNarration, narration, writer, { ...context, half: 'narration' })) return false;
        }
      }
      const copied = await this.bookRepo.upsertSyncedEpubProgressIfNewer({
        userId,
        fileId: target.targetFile.id,
        cfi: target.cfi,
        percentage: target.percentage,
        positionSeconds: target.positionSeconds,
        mediaOverlayFragment: target.mediaOverlayFragment,
        mediaOverlaySectionIndex: target.mediaOverlaySectionIndex,
        koreaderProgress: target.koreaderProgress,
        sourceUpdatedAt,
        guard: { writtenBy: writer.writtenBy, expected: stored ? progressStampsOf(stored) : null },
      });
      if (copied) return true;
      const latest = await this.bookRepo.findProgress(userId, target.targetFile.id);
      if (!progressRowMoved(stored, latest)) return false;
      stored = latest;
    }
    return false;
  }

  private async copyToAudio(
    userId: number,
    bookId: number,
    audio: AudioPosition,
    position: EbookOverlayPosition,
    sourceUpdatedAt: Date,
    writer: ProgressWriter,
    startedAt: number,
  ): Promise<boolean> {
    const incoming = { percentage: audio.percentage, tolerance: backMoveTolerance(position.audioTotalSeconds) };
    const isMarkedRead = () => this.bookRepo.isBookMarkedRead(userId, bookId);
    const context = { userId, bookId, half: 'audio', route: 'ebook_to_audio', startedAt, isMarkedRead } as const;
    let stored = await this.bookRepo.findAudioProgress(userId, bookId);
    for (let attempt = 0; attempt < 2; attempt++) {
      if (await refusesStaleBackMove(this.logger, stored ? storedAudioPosition(stored) : null, incoming, writer, context)) return false;
      const saved = await this.bookRepo.upsertAudioProgress(
        userId,
        bookId,
        audio.currentFileId,
        audio.positionSeconds,
        audio.percentage,
        sourceUpdatedAt,
        { writtenBy: writer.writtenBy, expectedRevision: stored?.revision ?? null },
      );
      if (saved) return true;
      const latest = await this.bookRepo.findAudioProgress(userId, bookId);
      if (latest?.revision === stored?.revision) return false;
      stored = latest;
    }
    return false;
  }

  private async resolveProgress(params: {
    bookId: number;
    currentFileId: number;
    positionSeconds: number;
    percentage: number;
  }): Promise<SyncResolution | null> {
    const syncFiles = await this.bookRepo.findAudioEbookProgressSyncFiles(params.bookId);
    if (!syncFiles) return null;

    const audioFiles = syncFiles.files.filter((file) => typeof file.format === 'string' && isAudioFormat(file.format));
    const currentAudioIndex = audioFiles.findIndex((file) => file.id === params.currentFileId);
    if (currentAudioIndex < 0) return null;

    const overlaySourceFile = this.selectOverlaySourceFile(syncFiles.files, syncFiles.primaryFileId);
    if (!overlaySourceFile) return null;

    const audioAbsoluteSeconds = this.computeAudioAbsoluteSeconds(audioFiles, currentAudioIndex, params.positionSeconds);
    const audioTotalSeconds = this.computeAudioTotalSeconds(audioFiles);
    if (audioAbsoluteSeconds === null || audioTotalSeconds === null) return null;

    const playlist = await this.getPlaylist(overlaySourceFile, params.bookId);
    if (playlist.items.length === 0 || playlist.durationSeconds == null || playlist.durationSeconds <= 0) return null;

    const overlaySeconds = this.mapAudioSecondsToOverlaySeconds(playlist, audioAbsoluteSeconds, audioTotalSeconds);
    if (overlaySeconds === null) return null;

    const item = this.findItemBySeconds(playlist, overlaySeconds);
    if (!item?.textFragment) return null;

    const targetFile = this.selectTargetFile(syncFiles.files, syncFiles.primaryFileId, overlaySourceFile);
    const epubFiles = syncFiles.files.filter((file) => file.format?.toLowerCase() === 'epub');
    const orderedTargets = [targetFile, ...epubFiles.filter((file) => file.id !== targetFile.id)];
    const percentage = this.clampPercentage((overlaySeconds / playlist.durationSeconds) * 100);
    const targets: EpubProgressResolution[] = [];
    for (const candidate of orderedTargets) {
      const resolved = await this.resolveFragmentPositions(candidate, item, overlaySourceFile.id);
      if (!resolved) continue;
      const share = percentage >= NARRATION_END_PERCENT ? null : await this.textPercentageAt(candidate.id, resolved.cfi);
      targets.push(this.toEpubTarget(resolved, item, overlaySourceFile, overlaySeconds, share ?? percentage));
    }
    if (targets.length === 0) return null;

    return {
      targets,
    };
  }

  /**
   * Places an EPUB position on the read-along file's narration, which is what every other copy
   * of the book is found through. Returns null before any file is parsed when there is nothing
   * to carry the position to, which is every sync of a read-along EPUB that sits on its own.
   */
  private async resolveEbookOverlayPosition(
    params: {
      bookId: number;
      bookFileId: number;
      cfi?: string | null;
      koreaderProgress?: string | null;
      positionSeconds?: number | null;
      mediaOverlayFragment?: string | null;
      mediaOverlaySectionIndex?: number | null;
    },
    syncSiblingEpubs: boolean,
  ): Promise<EbookOverlayPosition | null> {
    const syncFiles = await this.bookRepo.findAudioEbookProgressSyncFiles(params.bookId);
    if (!syncFiles) return null;

    const ebookFile = syncFiles.files.find((file) => file.id === params.bookFileId && file.format?.toLowerCase() === 'epub');
    if (!ebookFile) return null;

    const overlaySourceFile = this.selectOverlaySourceFile(syncFiles.files, syncFiles.primaryFileId);
    if (!overlaySourceFile) return null;

    const audioFiles = syncFiles.files.filter((file) => typeof file.format === 'string' && isAudioFormat(file.format));
    const audioTotalSeconds = this.computeAudioTotalSeconds(audioFiles);
    const siblingEpubFiles = syncSiblingEpubs
      ? syncFiles.files.filter((file) => file.id !== ebookFile.id && file.format?.toLowerCase() === 'epub')
      : [];
    if (audioTotalSeconds === null && siblingEpubFiles.length === 0) return null;

    const playlist = await this.getPlaylist(overlaySourceFile, params.bookId);
    if (playlist.items.length === 0 || playlist.durationSeconds == null || playlist.durationSeconds <= 0) return null;

    const overlaySeconds = await this.resolveOverlaySecondsFromEbookPosition(ebookFile, overlaySourceFile.id, playlist, params);
    if (overlaySeconds === null) return null;

    return {
      ebookFile,
      overlaySourceFile,
      playlist,
      overlayDurationSeconds: playlist.durationSeconds,
      overlaySeconds,
      audioFiles,
      audioTotalSeconds,
      siblingEpubFiles,
    };
  }

  private mapOverlayPositionToAudio(position: EbookOverlayPosition): AudioPosition | null {
    if (position.audioTotalSeconds === null) return null;

    const audioSeconds = this.mapOverlaySecondsToAudioSeconds(position.playlist, position.overlaySeconds, position.audioTotalSeconds);
    if (audioSeconds === null) return null;

    const filePosition = this.audioFilePositionForSeconds(position.audioFiles, audioSeconds);
    if (!filePosition) return null;

    return {
      currentFileId: filePosition.file.id,
      positionSeconds: filePosition.positionSeconds,
      percentage: this.clampPercentage((audioSeconds / position.audioTotalSeconds) * 100),
    };
  }

  /**
   * Where the position lands in every other EPUB of the book: the nearest narrated sentence,
   * located in each copy whose chapter text is identical.
   *
   * `percentage` is the source's own share of the text and is used as is: narration time drifts
   * from text wherever the pace changes or a section goes unnarrated, and KOReader decides by
   * percentage whether a pulled position is ahead of its own.
   */
  private async resolveSiblingEpubTargets(position: EbookOverlayPosition, percentage: number): Promise<EpubProgressResolution[]> {
    const item = this.findItemBySeconds(position.playlist, position.overlaySeconds);
    if (!item?.textFragment) return [];

    const targets: EpubProgressResolution[] = [];
    for (const candidate of position.siblingEpubFiles) {
      const resolved = await this.resolveFragmentPositions(candidate, item, position.overlaySourceFile.id);
      if (resolved) targets.push(this.toEpubTarget(resolved, item, position.overlaySourceFile, position.overlaySeconds, percentage));
    }
    return targets;
  }

  /**
   * A copy's synced position. The narration marker goes only to the read-along file: it names one
   * of that file's sentences, and the web reader opens a file at its stored marker before its cfi,
   * so a copy without media overlays given one would open at the start of the chapter.
   */
  private toEpubTarget(
    resolved: { targetFile: SyncFile; cfi: string; koreaderProgress: string | null },
    item: EpubMediaOverlayPlaylistItem,
    overlaySourceFile: SyncFile,
    overlaySeconds: number,
    percentage: number,
  ): EpubProgressResolution {
    const narration = resolved.targetFile.id === overlaySourceFile.id;
    return {
      ...resolved,
      percentage,
      positionSeconds: narration ? overlaySeconds : null,
      mediaOverlayFragment: narration ? this.itemFragment(item) : null,
      mediaOverlaySectionIndex: narration ? item.sectionIndex : null,
    };
  }

  private selectOverlaySourceFile(files: SyncFile[], primaryFileId: number | null): SyncFile | null {
    const overlayFiles = files.filter((file) => file.format?.toLowerCase() === 'epub' && file.mediaOverlayAvailable);
    return overlayFiles.find((file) => file.id === primaryFileId) ?? overlayFiles[0] ?? null;
  }

  private selectTargetFile(files: SyncFile[], primaryFileId: number | null, overlaySourceFile: SyncFile): SyncFile {
    const primaryFile = files.find((file) => file.id === primaryFileId && file.format?.toLowerCase() === 'epub');
    return primaryFile ?? overlaySourceFile;
  }

  private computeAudioAbsoluteSeconds(audioFiles: SyncFile[], currentAudioIndex: number, positionSeconds: number): number | null {
    let offset = 0;
    for (let i = 0; i < currentAudioIndex; i += 1) {
      const duration = audioFiles[i]?.durationSeconds;
      if (!this.isPositiveFinite(duration)) return null;
      offset += duration;
    }

    const currentDuration = audioFiles[currentAudioIndex]?.durationSeconds;
    const clampedPosition = this.isPositiveFinite(currentDuration) ? Math.min(positionSeconds, currentDuration) : positionSeconds;
    return offset + Math.max(0, clampedPosition);
  }

  private computeAudioTotalSeconds(audioFiles: SyncFile[]): number | null {
    let total = 0;
    for (const file of audioFiles) {
      if (!this.isPositiveFinite(file.durationSeconds)) return null;
      total += file.durationSeconds;
    }
    return total > 0 ? total : null;
  }

  /**
   * Where a narration marker sits on the narration clock, and how long that clock runs. Null when
   * the file has no narration to place it on.
   */
  async narrationClockPosition(params: {
    bookId: number;
    bookFileId: number;
    positionSeconds?: number | null;
    mediaOverlayFragment?: string | null;
    mediaOverlaySectionIndex?: number | null;
  }): Promise<{ seconds: number; totalSeconds: number } | null> {
    try {
      const syncFiles = await this.bookRepo.findAudioEbookProgressSyncFiles(params.bookId);
      const file = syncFiles?.files.find((candidate) => candidate.id === params.bookFileId && candidate.mediaOverlayAvailable === true);
      if (!file) return null;
      const playlist = await this.getPlaylist(file, params.bookId);
      if (playlist.items.length === 0 || !this.isPositiveFinite(playlist.durationSeconds)) return null;
      if (!this.isNonNegativeFinite(params.positionSeconds) && !params.mediaOverlayFragment) return null;
      const seconds = this.markerClockSeconds(playlist, playlist.durationSeconds, params);
      return { seconds, totalSeconds: playlist.durationSeconds };
    } catch {
      return null;
    }
  }

  /**
   * How far into the text a narration is, by the sentence it names or its seconds. Every position
   * of an EPUB is stored as this share: a narrator's pace makes the share of the audio another
   * number, by points, and one device's save then reads as a move back from another's.
   */
  async narrationTextPercentage(params: {
    bookId: number;
    bookFileId: number;
    positionSeconds?: number | null;
    mediaOverlayFragment?: string | null;
    mediaOverlaySectionIndex?: number | null;
  }): Promise<number | null> {
    const clock = await this.narrationClockPosition(params);
    if (!clock) return null;
    try {
      const file = (await this.bookRepo.findAudioEbookProgressSyncFiles(params.bookId))?.files.find(
        (candidate) => candidate.id === params.bookFileId,
      );
      if (!file) return null;
      const item = this.findItemBySeconds(await this.getPlaylist(file, params.bookId), clock.seconds);
      const place = item && (await this.resolveFragmentPositions(file, item, file.id));
      return place ? await this.textPercentageAt(file.id, place.cfi) : null;
    } catch {
      return null;
    }
  }

  /**
   * The stored half with its percentage measured again from the place it names. Rows saved as a
   * share of the audio are ahead of the text they stand for, and would refuse every other device.
   * A finished half keeps its figure, and so does one without a place to measure.
   */
  async storedOnTextScale(bookId: number, row: StoredProgressRow, half: 'text' | 'narration'): Promise<StoredPosition> {
    const stored = storedHalfPosition(row, half);
    if ((stored.percentage ?? 0) >= NARRATION_END_PERCENT) return stored;
    const measured =
      half === 'narration'
        ? await this.narrationTextPercentage({ bookId, ...row })
        : row.cfi
          ? await this.textPercentageAt(row.bookFileId, row.cfi)
          : null;
    return measured === null ? stored : { ...stored, percentage: measured };
  }

  private async judgedPosition(
    bookId: number,
    row: StoredProgressRow,
    half: 'text' | 'narration',
    incoming: IncomingPosition,
    writer: ProgressWriter,
  ): Promise<StoredPosition> {
    const stored = storedHalfPosition(row, half);
    return isStaleBackMove(stored, incoming, writer) ? this.storedOnTextScale(bookId, row, half) : stored;
  }

  private async textPercentageAt(bookFileId: number, cfi: string): Promise<number | null> {
    try {
      const percentage = await this.positionConverter.cfiToPercentage({ bookFileId, cfi });
      return percentage == null ? null : this.clampPercentage(percentage);
    } catch {
      return null;
    }
  }

  /**
   * A marker's seconds on the narration clock. The sentence it names decides where it is: a player
   * can count its seconds along the audio instead, which runs longer by every pause between clips,
   * so seconds that fall well outside the named sentence are not this clock's and its start stands.
   */
  private markerClockSeconds(
    playlist: EpubMediaOverlayPlaylist,
    totalSeconds: number,
    marker: { positionSeconds?: number | null; mediaOverlayFragment?: string | null; mediaOverlaySectionIndex?: number | null },
  ): number {
    const seconds = this.isNonNegativeFinite(marker.positionSeconds) ? marker.positionSeconds : null;
    const named = marker.mediaOverlayFragment
      ? this.findItemStartByFragment(playlist, marker.mediaOverlayFragment, marker.mediaOverlaySectionIndex ?? null)
      : null;
    if (!named) return Math.max(0, Math.min(totalSeconds, seconds ?? 0));
    if (seconds === null) return named.startSeconds;
    const end = named.startSeconds + (this.isPositiveFinite(named.item.durationSeconds) ? named.item.durationSeconds : 0);
    const inside = seconds >= named.startSeconds - NARRATION_PAGE_SECONDS && seconds <= end + NARRATION_PAGE_SECONDS;
    return inside ? Math.min(totalSeconds, seconds) : named.startSeconds;
  }

  private timelineOf(playlist: EpubMediaOverlayPlaylist): AudioTimeline | null {
    if (!this.timelines.has(playlist)) this.timelines.set(playlist, buildAudioTimeline(playlist.items));
    return this.timelines.get(playlist) ?? null;
  }

  /**
   * The narration clock counts only the sentences that have a clip, so it runs shorter than the
   * audiobook by every pause and unaligned stretch. Positions are carried over the audio the
   * clips point into instead, which is the audiobook's own timeline.
   */
  private mapAudioSecondsToOverlaySeconds(playlist: EpubMediaOverlayPlaylist, audioSeconds: number, audioTotalSeconds: number): number | null {
    const timeline = this.timelineOf(playlist);
    if (!timeline || !readAloudDurationsMatch(audioTotalSeconds, timeline.totalSeconds)) return null;

    const timelineSeconds = Math.min(timeline.totalSeconds, Math.max(0, audioSeconds) * (timeline.totalSeconds / audioTotalSeconds));
    return timelineSecondsToNarratedSeconds(playlist.items, timeline, timelineSeconds);
  }

  private mapOverlaySecondsToAudioSeconds(playlist: EpubMediaOverlayPlaylist, overlaySeconds: number, audioTotalSeconds: number): number | null {
    const timeline = this.timelineOf(playlist);
    if (!timeline || !readAloudDurationsMatch(audioTotalSeconds, timeline.totalSeconds)) return null;

    const timelineSeconds = narratedSecondsToTimelineSeconds(playlist.items, timeline, overlaySeconds);
    if (timelineSeconds === null) return null;
    return Math.max(0, Math.min(audioTotalSeconds, timelineSeconds * (audioTotalSeconds / timeline.totalSeconds)));
  }

  private async resolveOverlaySecondsFromEbookPosition(
    ebookFile: SyncFile,
    overlaySourceFileId: number,
    playlist: EpubMediaOverlayPlaylist,
    params: {
      cfi?: string | null;
      koreaderProgress?: string | null;
      positionSeconds?: number | null;
      mediaOverlayFragment?: string | null;
      mediaOverlaySectionIndex?: number | null;
    },
  ): Promise<number | null> {
    // A copy without media overlays has no narration of its own. A marker it sends back is one an
    // earlier sync left on it, and its text position is the only one it can speak for.
    const hasNarration = ebookFile.mediaOverlayAvailable === true;
    if (
      hasNarration &&
      this.isNonNegativeFinite(params.positionSeconds) &&
      (params.mediaOverlayFragment || params.mediaOverlaySectionIndex != null) &&
      playlist.durationSeconds != null
    ) {
      return this.markerClockSeconds(playlist, playlist.durationSeconds, params);
    }

    if (hasNarration && params.mediaOverlayFragment) {
      const match = this.findItemStartByFragment(playlist, params.mediaOverlayFragment, params.mediaOverlaySectionIndex ?? null);
      if (match) return match.startSeconds;
    }

    const nearest = await this.nearestNarratedFragment(
      ebookFile.id,
      overlaySourceFileId,
      playlist,
      params.cfi ?? null,
      params.koreaderProgress ?? null,
    );
    if (nearest) {
      const match = this.findItemStartByFragmentId(playlist, nearest.fragment, nearest.chapterIndex);
      if (match) return match.startSeconds;
    }

    return null;
  }

  /**
   * The narrated sentence a text position falls in: the last one that starts at or before it. A
   * position in a section nobody narrates, such as the cover or the front matter, takes the first
   * sentence after it, or the last one before it when nothing after is narrated. Without that, a
   * reader back on the cover left the narration wherever it had been, however far ahead.
   */
  private async nearestNarratedFragment(
    ebookFileId: number,
    overlaySourceFileId: number,
    playlist: EpubMediaOverlayPlaylist,
    cfi: string | null,
    xpointer: string | null,
  ): Promise<{ fragment: string; chapterIndex: number | null } | null> {
    if (!cfi && !xpointer) return null;
    const candidates = playlist.items
      .filter((item): item is EpubMediaOverlayPlaylistItem & { textFragment: string } => !!item.textFragment)
      .map((item) => ({ chapterIndex: item.sectionIndex, fragment: item.textFragment }));
    const nearest = await this.positionConverter.nearestFragmentForPosition({
      bookFileId: ebookFileId,
      cfi,
      xpointer,
      candidates,
      sourceBookFileId: overlaySourceFileId,
    });
    if (nearest.status !== 'failed' && nearest.fragment) return { fragment: nearest.fragment, chapterIndex: nearest.chapterIndex ?? null };
    if (nearest.reason !== 'no_candidate_fragments' || nearest.chapterIndex == null) return null;
    const section = nearest.chapterIndex;
    const adjacent =
      candidates.find((candidate) => candidate.chapterIndex > section) ?? candidates.findLast((candidate) => candidate.chapterIndex < section);
    return adjacent ? { fragment: adjacent.fragment, chapterIndex: adjacent.chapterIndex } : null;
  }

  /**
   * Whether a sentence lies further behind another than a page reaches: in an earlier section,
   * which a page never spans, or more narration back than a page holds on a phone or an e-reader.
   */
  private isWellBehind(playlist: EpubMediaOverlayPlaylist, sentence: number, from: number): boolean {
    const behind = playlist.items[sentence];
    const ahead = playlist.items[from];
    if (!behind || !ahead || sentence >= from) return false;
    if (behind.sectionIndex !== ahead.sectionIndex) return true;
    let between = 0;
    for (let index = sentence; index < from; index += 1) {
      const duration = playlist.items[index]?.durationSeconds;
      if (this.isPositiveFinite(duration)) between += duration;
    }
    return between > NARRATION_PAGE_SECONDS;
  }

  /** Where in the playlist a stored marker sits, by its sentence first and its seconds after. */
  private markerItemIndex(
    playlist: EpubMediaOverlayPlaylist,
    marker: { positionSeconds: number | null; mediaOverlayFragment: string | null; mediaOverlaySectionIndex: number | null },
  ): number | null {
    const fragment = marker.mediaOverlayFragment;
    if (fragment) {
      const index = playlist.items.findIndex((item) => this.itemMatchesFragment(item, fragment, marker.mediaOverlaySectionIndex));
      if (index >= 0) return index;
    }
    if (this.isNonNegativeFinite(marker.positionSeconds)) {
      const item = this.findItemBySeconds(playlist, marker.positionSeconds);
      if (item) return playlist.items.indexOf(item);
    }
    return null;
  }

  private findItemBySeconds(playlist: EpubMediaOverlayPlaylist, positionSeconds: number): EpubMediaOverlayPlaylistItem | null {
    return locateItemByNarratedSeconds(playlist.items, positionSeconds)?.item ?? null;
  }

  private findItemStartByFragment(
    playlist: EpubMediaOverlayPlaylist,
    fragment: string,
    sectionIndex: number | null,
  ): { item: EpubMediaOverlayPlaylistItem; startSeconds: number } | null {
    let elapsed = 0;
    for (const item of playlist.items) {
      const startSeconds = elapsed;
      if (this.itemMatchesFragment(item, fragment, sectionIndex)) return { item, startSeconds };
      if (this.isPositiveFinite(item.durationSeconds)) elapsed += item.durationSeconds;
    }
    return null;
  }

  private findItemStartByFragmentId(
    playlist: EpubMediaOverlayPlaylist,
    fragment: string,
    sectionIndex: number | null,
  ): { item: EpubMediaOverlayPlaylistItem; startSeconds: number } | null {
    let elapsed = 0;
    for (const item of playlist.items) {
      const startSeconds = elapsed;
      if (item.textFragment === fragment && (sectionIndex == null || item.sectionIndex === sectionIndex)) return { item, startSeconds };
      if (this.isPositiveFinite(item.durationSeconds)) elapsed += item.durationSeconds;
    }
    return null;
  }

  private audioFilePositionForSeconds(audioFiles: SyncFile[], audioSeconds: number): { file: SyncFile; positionSeconds: number } | null {
    let elapsed = 0;
    for (let index = 0; index < audioFiles.length; index += 1) {
      const file = audioFiles[index];
      if (!file || !this.isPositiveFinite(file.durationSeconds)) return null;
      const isLast = index === audioFiles.length - 1;
      if (isLast || elapsed + file.durationSeconds > audioSeconds) {
        return {
          file,
          positionSeconds: Math.max(0, Math.min(file.durationSeconds, audioSeconds - elapsed)),
        };
      }
      elapsed += file.durationSeconds;
    }
    return null;
  }

  private async resolveFragmentPositions(
    targetFile: SyncFile,
    item: EpubMediaOverlayPlaylistItem,
    sourceBookFileId: number,
  ): Promise<{ targetFile: SyncFile; cfi: string; koreaderProgress: string | null } | null> {
    if (!item.textFragment) return null;
    const outcome = await this.positionConverter.fragmentToPositions({
      bookFileId: targetFile.id,
      chapterIndex: item.sectionIndex,
      fragment: item.textFragment,
      sourceBookFileId,
    });
    if (outcome.status === 'failed' || !outcome.cfi) return null;
    return { targetFile, cfi: outcome.cfi, koreaderProgress: outcome.koreaderProgress ?? null };
  }

  private async getPlaylist(file: SyncFile, bookId: number): Promise<EpubMediaOverlayPlaylist> {
    const { mtimeMs } = await stat(file.absolutePath);
    const cached = this.playlistCache.get(file.id);
    if (cached && cached.absolutePath === file.absolutePath && cached.mtimeMs === mtimeMs) {
      cached.lastAccessed = Date.now();
      return cached.playlist;
    }

    const playlist = await buildEpubMediaOverlayPlaylistFromFile(file.absolutePath, bookId, file.id);
    this.playlistCache.set(file.id, { absolutePath: file.absolutePath, mtimeMs, playlist, lastAccessed: Date.now() });
    this.evictPlaylistCache();
    return playlist;
  }

  private evictPlaylistCache(): void {
    if (this.playlistCache.size <= PLAYLIST_CACHE_MAX) return;
    const oldest = [...this.playlistCache.entries()].sort((a, b) => a[1].lastAccessed - b[1].lastAccessed)[0];
    if (oldest) this.playlistCache.delete(oldest[0]);
  }

  private itemFragment(item: EpubMediaOverlayPlaylistItem): string {
    return item.textFragment ? `${item.textHref}#${item.textFragment}` : item.textHref;
  }

  private itemMatchesFragment(item: EpubMediaOverlayPlaylistItem, rawFragment: string, sectionIndex: number | null): boolean {
    if (sectionIndex != null && item.sectionIndex !== sectionIndex) return false;
    if (this.itemFragment(item) === rawFragment) return true;

    const [, splitFragment] = rawFragment.split('#');
    const fragment = splitFragment ?? rawFragment;
    return !!fragment && item.textFragment === fragment;
  }

  private isPositiveFinite(value: number | null | undefined): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0;
  }

  private isNonNegativeFinite(value: number | null | undefined): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0;
  }

  private clampPercentage(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.max(0, Math.min(100, value));
  }
}
