import { ForbiddenException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Stats } from 'fs';
import { open, stat, type FileHandle } from 'fs/promises';
import { extname } from 'path';
import type { Readable } from 'stream';
import * as unzipper from 'unzipper';
import { XMLParser } from 'fast-xml-parser';

import { BOOK_FILE_MISSING_ERROR_CODE } from '@bookorbit/types';
import type { EpubBookInfo, EpubManifestItem, EpubMediaOverlayPlaylist, EpubSpineItem, EpubTocItem } from '@bookorbit/types';
import { BookReadService } from '../../book/book-read.service';
import { BookService } from '../../book/book.service';
import type { RequestUser } from '../../../common/types/request-user';
import { sanitizeLogValue } from '../../../common/utils/log-sanitize.utils';
import { buildEpubMediaOverlayPlaylist, cleanEpubZipPath, findEpubZipEntry } from './epub-media-overlay';
import { parseEpubPackage } from './epub-package';
import { watchEpubRange, type EpubRangeOutcome } from './epub-range-watch';
import {
  epubZipEntryDataOffset,
  epubZipEntryRecord,
  openEpubZipDirectory,
  openEpubZipEntryRange,
  type EpubZipEntryRecord,
} from './epub-zip-entry-stream';

const CONTENT_TYPES: Record<string, string> = {
  '.xhtml': 'application/xhtml+xml',
  '.html': 'application/xhtml+xml',
  '.htm': 'application/xhtml+xml',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  '.xml': 'application/xml',
  '.ncx': 'application/x-dtbncx+xml',
  '.opf': 'application/oebps-package+xml',
  '.smil': 'application/smil+xml',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.opus': 'audio/ogg',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

const MAX_CACHE = 50;
const AUDIO_TYPE = /^(audio|video)\//i;
const OPTIONAL_META_INF_FILES = [
  'META-INF/encryption.xml',
  'META-INF/com.apple.ibooks.display-options.xml',
  'META-INF/com.kobobooks.display-options.xml',
  'META-INF/calibre_bookmarks.txt',
] as const;

interface CacheEntry {
  info: EpubBookInfo;
  /** Which copy of the file this is: see `copyStamp`. */
  stamp: string;
  validPaths: Set<string>;
  lastAccessed: number;
  /** Narration playlists built from this copy of the file, by `bookId:fileId`. */
  playlists?: Map<string, Promise<EpubMediaOverlayPlaylist>>;
  /**
   * The zip entries a narration file can be, read once per copy instead of once per range request.
   * Files named as pages, images and the like are left out: a page-image book can hold tens of thousands.
   */
  mediaEntries?: Promise<MediaEntry[]>;
}

interface MediaEntry {
  path: string;
  entry: EpubZipEntryRecord;
  /** Read from the local header only when bytes are sent, so a 416 or an empty entry never needs it. */
  dataStart: (file: FileHandle) => Promise<number>;
}

/**
 * Size, inode, mtime and ctime together name a copy: a file replaced within the mtime's resolution, or with
 * its mtime kept, is read again, and so is a rewrite in place that keeps the size, the inode and a restored mtime.
 */
function copyStamp(stats: Stats): string {
  return `${stats.size}:${stats.ino}:${stats.mtimeMs}:${stats.ctimeMs}`;
}

/** The entry's data offset, read once; a failure is not kept, so the next request reads it again. */
function lazyDataStart(entry: EpubZipEntryRecord): (file: FileHandle) => Promise<number> {
  let read: Promise<number> | undefined;
  return (file) => {
    if (read) return read;
    const current = epubZipEntryDataOffset(file, entry);
    read = current;
    current.catch(() => {
      if (read === current) read = undefined;
    });
    return current;
  };
}

/** A media-overlay range request whose first byte takes longer than this is logged with its Range header. */
export const EPUB_SLOW_RANGE_MS = 300;
const COMPRESSION_STORED = 0;

interface EpubFileResolution {
  fileId: number | null;
  absolutePath: string;
  readerPath: string;
  fileHash?: string | null;
  sizeBytes?: number | null;
}

interface ByteRange {
  start: number;
  end: number;
}

interface MediaOverlayFileResponse {
  body: Readable | Buffer;
  /** Bytes in `body`, for Content-Length. */
  length: number;
  contentType: string;
  size: number;
  status: number;
  contentRange: string | null;
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
});

function toArray<T>(v: T | T[] | undefined | null): T[] {
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
}

function getText(v: unknown): string | null {
  if (typeof v === 'string') return v.trim() || null;
  if (typeof v === 'number') return String(v);
  if (v != null && typeof v === 'object') {
    const text = (v as Record<string, unknown>)['#text'];
    if (typeof text === 'string') return text.trim() || null;
    if (typeof text === 'number') return String(text);
  }
  return null;
}

function safeDecodeURI(path: string): string {
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
}

function normalizeZipPath(path: string): string {
  const clean = safeDecodeURI((path ?? '').replace(/\\/g, '/')).replace(/^\/+/, '');
  const parts = clean.split('/');
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (resolved.length > 0) resolved.pop();
      continue;
    }
    resolved.push(part);
  }
  return resolved.join('/');
}

function resolveHref(href: string, basePath: string): string {
  if (!href || /^[a-z][a-z\d+.-]*:/i.test(href)) return href;
  const decoded = safeDecodeURI(href);
  const [pathWithQuery, fragment] = decoded.split('#');
  const path = pathWithQuery.split('?')[0];
  const resolvedPath = path.startsWith('/') ? normalizeZipPath(path) : normalizeZipPath(basePath + path);
  return fragment ? `${resolvedPath}#${fragment}` : resolvedPath;
}

function guessContentType(path: string): string {
  const dot = path.lastIndexOf('.');
  if (dot < 0) return 'application/octet-stream';
  return CONTENT_TYPES[path.slice(dot).toLowerCase()] ?? 'application/octet-stream';
}

function parseNavOl(ol: Record<string, unknown>, basePath: string): EpubTocItem[] {
  return toArray(ol?.li as any)
    .map((li: any) => {
      const a = li?.a as Record<string, unknown> | string | undefined;
      let label = '';
      let href: string | undefined;

      if (typeof a === 'string') {
        label = a.trim();
      } else if (a != null) {
        label = getText(a) ?? getText(a.span) ?? '';
        const rawHref = a['@_href'] as string | undefined;
        if (rawHref && !rawHref.startsWith('http')) href = resolveHref(rawHref, basePath);
        else href = rawHref;
      }

      const nestedOl = li?.ol as Record<string, unknown> | undefined;
      const children = nestedOl ? parseNavOl(nestedOl, basePath) : undefined;

      return { label, href, children: children?.length ? children : undefined } satisfies EpubTocItem;
    })
    .filter((item) => item.label.length > 0);
}

function parseNcxNavPoints(parent: Record<string, unknown>, basePath: string): EpubTocItem[] {
  return toArray(parent?.navPoint as any)
    .map((np: any) => {
      const navLabel = np?.navLabel as Record<string, unknown> | undefined;
      const label = getText(navLabel?.text) ?? '';

      const content = np?.content as Record<string, string> | undefined;
      let href = content?.['@_src'];
      if (href && !href.startsWith('http')) href = resolveHref(href, basePath);

      const children = parseNcxNavPoints(np, basePath);
      return { label, href, children: children.length ? children : undefined } satisfies EpubTocItem;
    })
    .filter((item) => item.label.length > 0);
}

async function parseEpub(epubPath: string): Promise<EpubBookInfo> {
  const zip = await unzipper.Open.file(epubPath);

  const containerEntry = findEpubZipEntry(zip.files, 'META-INF/container.xml');
  if (!containerEntry) throw new Error('Missing META-INF/container.xml');
  const containerDoc = xmlParser.parse(await containerEntry.buffer()) as Record<string, unknown>;

  const container = containerDoc['container'] as Record<string, unknown>;
  const rootfiles = (container?.rootfiles as Record<string, unknown>)?.rootfile;
  const rootfile: unknown = Array.isArray(rootfiles) ? rootfiles[0] : rootfiles;
  const opfPath = (rootfile as Record<string, string>)?.['@_full-path'];
  if (!opfPath) throw new Error('Cannot find OPF path in container.xml');

  const rootPath = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';

  const opfEntry = findEpubZipEntry(zip.files, opfPath);
  if (!opfEntry) throw new Error(`OPF not found: ${opfPath}`);
  const pkg = parseEpubPackage(await opfEntry.buffer());
  const manifestEl = pkg['manifest'] as Record<string, unknown> | undefined;
  const spineEl = pkg['spine'] as Record<string, unknown> | undefined;
  const metadataEl = pkg['metadata'] as Record<string, unknown> | undefined;

  const manifestById = new Map<string, EpubManifestItem>();
  const manifest: EpubManifestItem[] = toArray(manifestEl?.item as any).map((item: any) => {
    const id = item['@_id'];
    const relHref = item['@_href'];
    const mediaType = item['@_media-type'] ?? 'application/octet-stream';
    const propertiesStr = item['@_properties'];
    const properties = propertiesStr ? propertiesStr.split(/\s+/) : undefined;
    const mediaOverlay = item['@_media-overlay'];
    const fullHref = normalizeZipPath(resolveHref(relHref, rootPath).split('#')[0]);
    const size = findEpubZipEntry(zip.files, fullHref)?.uncompressedSize ?? 0;
    const manifestItem: EpubManifestItem = {
      id,
      href: fullHref,
      mediaType,
      size,
      ...(properties ? { properties } : {}),
      ...(typeof mediaOverlay === 'string' && mediaOverlay ? { mediaOverlay } : {}),
    };
    manifestById.set(id, manifestItem);
    return manifestItem;
  });

  const spine: EpubSpineItem[] = toArray(spineEl?.itemref as any).reduce<EpubSpineItem[]>((acc, itemref: any) => {
    const idref = itemref['@_idref'];
    const m = manifestById.get(idref);
    if (m) acc.push({ idref, href: m.href, mediaType: m.mediaType, linear: itemref['@_linear'] !== 'no' });
    return acc;
  }, []);

  const metadata: Record<string, unknown> = {};
  if (metadataEl) {
    const title = getText(metadataEl['dc:title']);
    const creator = getText(toArray(metadataEl['dc:creator'])[0]);
    const language = getText(metadataEl['dc:language']);
    const publisher = getText(metadataEl['dc:publisher']);
    const description = getText(metadataEl['dc:description']);
    const identifier = getText(toArray(metadataEl['dc:identifier'])[0]);
    if (title) metadata.title = title;
    if (creator) metadata.creator = creator;
    if (language) metadata.language = language;
    if (publisher) metadata.publisher = publisher;
    if (description) metadata.description = description;
    if (identifier) metadata.identifier = identifier;
  }

  let coverPath: string | null = manifest.find((m) => m.properties?.includes('cover-image'))?.href ?? null;
  if (!coverPath && metadataEl) {
    const coverMeta = toArray(metadataEl['meta'] as any).find((m: any) => m['@_name'] === 'cover');
    if (coverMeta) coverPath = manifestById.get((coverMeta as any)['@_content'])?.href ?? null;
  }

  let toc: EpubTocItem | null = null;

  const navItem = manifest.find((m) => m.properties?.includes('nav'));
  if (navItem) {
    try {
      const navEntry = findEpubZipEntry(zip.files, navItem.href);
      if (navEntry) {
        const navDoc = xmlParser.parse(await navEntry.buffer()) as Record<string, unknown>;
        const navDir = navItem.href.includes('/') ? navItem.href.slice(0, navItem.href.lastIndexOf('/') + 1) : rootPath;
        const html = (navDoc['html'] ?? navDoc) as Record<string, unknown>;
        const body = html['body'] as Record<string, unknown> | undefined;
        const navs = toArray(body?.nav as any);
        const tocNav = (navs.find((n: any) => {
          const type = n['@_epub:type'] ?? n['@_type'];
          return typeof type === 'string' && type.split(/\s+/).includes('toc');
        }) ?? navs[0]) as Record<string, unknown> | undefined;
        if (tocNav) {
          const ol = tocNav['ol'] as Record<string, unknown> | undefined;
          if (ol) toc = { label: 'Table of Contents', children: parseNavOl(ol, navDir) };
        }
      }
    } catch {
      // fall through to NCX
    }
  }

  if (!toc) {
    const ncxItem = manifest.find((m) => m.mediaType === 'application/x-dtbncx+xml');
    if (ncxItem) {
      try {
        const ncxEntry = findEpubZipEntry(zip.files, ncxItem.href);
        if (ncxEntry) {
          const ncxDoc = xmlParser.parse(await ncxEntry.buffer()) as Record<string, unknown>;
          const ncxDir = ncxItem.href.includes('/') ? ncxItem.href.slice(0, ncxItem.href.lastIndexOf('/') + 1) : rootPath;
          const ncx = (ncxDoc['ncx'] ?? ncxDoc) as Record<string, unknown>;
          const navMap = ncx['navMap'] as Record<string, unknown> | undefined;
          if (navMap) toc = { label: 'Table of Contents', children: parseNcxNavPoints(navMap, ncxDir) };
        }
      } catch {
        // TOC unavailable
      }
    }
  }

  const optionalFiles = OPTIONAL_META_INF_FILES.filter((path) => findEpubZipEntry(zip.files, path));

  return { containerPath: opfPath, rootPath, spine, manifest, optionalFiles, toc, metadata, coverPath };
}

/**
 * The contents title for the spine item holding `chapterHref`: its own entry, else the nearest entry before it in
 * reading order, as a reader shows it. Within one file only the first entry can be placed without the text offset.
 */
export function chapterTitleForHref(info: Pick<EpubBookInfo, 'spine' | 'toc'>, chapterHref: string): string | null {
  const wanted = normalizeZipPath(chapterHref.split('#')[0]);
  if (!wanted) return null;
  const spineIndexOf = (href: string) => {
    const path = normalizeZipPath(href.split('#')[0]);
    return info.spine.findIndex((item) => {
      const spinePath = normalizeZipPath(item.href);
      return spinePath === path || spinePath.endsWith(`/${path}`) || path.endsWith(`/${spinePath}`);
    });
  };
  const target = spineIndexOf(wanted);
  if (target < 0) return null;
  let best: { label: string; spineIndex: number } | null = null;
  const visit = (items: EpubTocItem[] | undefined) => {
    for (const item of items ?? []) {
      const spineIndex = item.href ? spineIndexOf(item.href) : -1;
      const label = item.label.trim();
      if (label && spineIndex >= 0 && spineIndex <= target) {
        if (!best || spineIndex > best.spineIndex || (spineIndex === best.spineIndex && spineIndex < target)) best = { label, spineIndex };
      }
      visit(item.children);
    }
  };
  visit(info.toc?.children);
  return (best as { label: string } | null)?.label ?? null;
}

@Injectable()
export class EpubService {
  private readonly logger = new Logger(EpubService.name);
  /** Overridden in tests. */
  slowRangeMs = EPUB_SLOW_RANGE_MS;
  private readonly cache = new Map<string, CacheEntry>();
  /**
   * Copies being read, by path and then by stamp, so requests that arrive together share one read of a
   * copy, and a read of the old copy during a rename never cancels the read of the new one.
   */
  private readonly loading = new Map<string, Map<string, Promise<CacheEntry>>>();

  constructor(
    private readonly bookReadService: BookReadService,
    private readonly bookService: BookService,
  ) {}

  async getBookInfo(bookId: number, fileId: number | undefined, user: RequestUser): Promise<EpubBookInfo> {
    const epubPath = await this.resolveEpubPath(bookId, fileId, user);
    return (await this.getCachedEntry(epubPath)).info;
  }

  /** The contents title for a chapter file of a book file the caller already resolved, or null when it cannot be read. */
  async chapterTitleForFile(absolutePath: string, chapterHref: string): Promise<string | null> {
    try {
      return chapterTitleForHref((await this.getCachedEntry(absolutePath)).info, chapterHref);
    } catch {
      return null;
    }
  }

  async getMediaOverlayPlaylist(bookId: number, fileId: number | undefined, user: RequestUser): Promise<EpubMediaOverlayPlaylist> {
    const resolved = await this.resolveEpubFile(bookId, fileId, user);
    const cached = await this.getCachedEntry(resolved.absolutePath);
    return this.cachedPlaylist(cached, resolved.absolutePath, bookId, resolved.fileId);
  }

  /**
   * The playlist, built once per copy of the file. It parses every SMIL in the book, and an audio
   * request for a resource the manifest leaves out needs it for each of the many ranges of a clip.
   */
  private cachedPlaylist(entry: CacheEntry, absolutePath: string, bookId: number, fileId: number | null): Promise<EpubMediaOverlayPlaylist> {
    const playlists = (entry.playlists ??= new Map());
    const key = `${bookId}:${fileId ?? ''}`;
    const existing = playlists.get(key);
    if (existing) return existing;
    const built = buildEpubMediaOverlayPlaylist(absolutePath, entry.info, bookId, fileId);
    playlists.set(key, built);
    // A failure is not kept, so the next request tries again.
    built.catch(() => {
      if (playlists.get(key) === built) playlists.delete(key);
    });
    return built;
  }

  /**
   * The audio resource a request names. The manifest is already in memory, while the playlist reads every
   * SMIL in the book, seconds for a long one, so it is asked only for audio the manifest does not declare.
   */
  private async findMediaResource(
    cached: CacheEntry,
    absolutePath: string,
    bookId: number,
    fileId: number | null,
    href: string,
  ): Promise<{ href: string; mediaType: string } | undefined> {
    const declared = cached.info.manifest.find((item) => item.href === href && AUDIO_TYPE.test(item.mediaType));
    if (declared) return declared;
    const playlist = await this.cachedPlaylist(cached, absolutePath, bookId, fileId);
    return playlist.resources.find((item) => item.href === href);
  }

  /** Every entry that can be narration, from one read of the directory through this request's descriptor. */
  private cachedMediaEntries(cached: CacheEntry, file: FileHandle, size: number): Promise<MediaEntry[]> {
    if (cached.mediaEntries) return cached.mediaEntries;
    const read = openEpubZipDirectory(file, size).then((zip) =>
      zip.files
        .filter(({ path }) => AUDIO_TYPE.test(CONTENT_TYPES[extname(path).toLowerCase()] ?? 'audio/unknown'))
        .map((found) => {
          const entry = epubZipEntryRecord(found);
          return { path: entry.path, entry, dataStart: lazyDataStart(entry) };
        }),
    );
    cached.mediaEntries = read;
    // A failure is not kept, so the next request tries again.
    read.catch(() => {
      if (cached.mediaEntries === read) cached.mediaEntries = undefined;
    });
    return read;
  }

  /**
   * One line when a sent range ends: a warning when it failed, and a line when its first byte was slow.
   * Time to first byte is the server's own cost (access check, lookups, and for a deflated entry the
   * inflate up to the start); what follows is paced by the player, which stops reading once it has
   * buffered enough, so the duration and an abort are reported but never judged.
   */
  private logRange(fields: string, startedAt: number, outcome: EpubRangeOutcome): void {
    const firstByteMs = outcome.firstByteAt === null ? null : outcome.firstByteAt - startedAt;
    const timing = `firstByteMs=${firstByteMs ?? 'none'} durationMs=${Date.now() - startedAt} read=${outcome.read}`;
    if (outcome.error) {
      this.logger.warn(
        `[epub.media_overlay_range] [fail] ${fields} ${timing} errorClass=${outcome.error.name} error="${sanitizeLogValue(outcome.error.message.slice(0, 200))}" - media-overlay range failed while sent`,
      );
    } else if (firstByteMs !== null && firstByteMs >= this.slowRangeMs) {
      this.logger.log(`[epub.media_overlay_range] [end] ${fields} ${timing} aborted=${outcome.aborted} - slow media-overlay range request`);
    }
  }

  /** A file listed but not on disk is a 404 with its code and no path, never a server error. */
  private async openBookFile(epubPath: string): Promise<FileHandle> {
    try {
      return await open(epubPath, 'r');
    } catch (error) {
      throw this.missingBookFile(epubPath, error);
    }
  }

  /** Never rejects: the answer is settled by then, and nothing awaits the close after a sent range. */
  private async closeBookFile(file: FileHandle, ids: string, startedAt: number): Promise<void> {
    try {
      await file.close();
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      this.logger.warn(
        `[epub.media_overlay_range] [fail] ${ids} durationMs=${Date.now() - startedAt} errorClass=${failure.name} error="${sanitizeLogValue(failure.message.slice(0, 200))}" - closing book file failed`,
      );
    }
  }

  /**
   * `filePath` is a playlist resource href as the router decoded it, or as a Watch ticket holds it.
   * It is compared with the playlist's hrefs as it is, never decoded again, so a name holding a
   * literal `%` still names its own entry.
   */
  async streamMediaOverlayFile(
    bookId: number,
    filePath: string,
    fileId: number | undefined,
    rangeHeader: string | undefined,
    user: RequestUser,
  ): Promise<MediaOverlayFileResponse> {
    const startedAt = Date.now();
    if (filePath.includes('..')) throw new ForbiddenException('Invalid path');
    const requestedPath = cleanEpubZipPath(filePath);
    if (!requestedPath) throw new ForbiddenException('Invalid path');

    const resolved = await this.resolveEpubFile(bookId, fileId, user);
    const ids = `bookId=${bookId} fileId=${resolved.fileId ?? 'none'}`;
    const rangeField = `range=${rangeHeader ? `"${sanitizeLogValue(rangeHeader)}"` : 'none'}`;
    // One descriptor serves the stat, the directory, the header and the bytes, so a copy replaced by a
    // rename meanwhile never lends its cached offsets to the new file.
    const file = await this.openBookFile(resolved.absolutePath);
    let sending = false;
    try {
      const stats = await file.stat();
      const cached = await this.getCachedEntry(resolved.absolutePath, stats);
      const resource = await this.findMediaResource(cached, resolved.absolutePath, bookId, resolved.fileId, requestedPath);
      if (!resource) throw new NotFoundException(`Media-overlay resource not in playlist: ${requestedPath}`);

      const media = findEpubZipEntry(await this.cachedMediaEntries(cached, file, stats.size), resource.href);
      if (!media) throw new NotFoundException(`Entry not in archive: ${requestedPath}`);
      const { entry } = media;

      const size = entry.uncompressedSize;
      const range = this.parseRange(rangeHeader, size);
      if (range === 'unsatisfiable') {
        return {
          body: Buffer.alloc(0),
          length: 0,
          contentType: resource.mediaType,
          size,
          status: 416,
          contentRange: `bytes */${size}`,
        };
      }
      const start = range?.start ?? 0;
      const end = range?.end ?? size - 1;
      const length = end - start + 1;
      let body: Readable | Buffer = Buffer.alloc(0);
      if (length > 0) {
        const stream = await openEpubZipEntryRange(file, entry, start, end, await media.dataStart(file));
        const fields = `${ids} ${rangeField} bytes=${length} size=${size} stored=${entry.compressionMethod === COMPRESSION_STORED}`;
        body = watchEpubRange(stream, (outcome) => {
          void this.closeBookFile(file, ids, startedAt);
          this.logRange(fields, startedAt, outcome);
        });
        sending = true;
      }
      return {
        body,
        length,
        contentType: resource.mediaType,
        size,
        status: range ? 206 : 200,
        contentRange: range ? `bytes ${start}-${end}/${size}` : null,
      };
    } catch (error) {
      if (!(error instanceof HttpException)) {
        const failure = error instanceof Error ? error : new Error(String(error));
        this.logger.warn(
          `[epub.media_overlay_range] [fail] ${ids} ${rangeField} durationMs=${Date.now() - startedAt} errorClass=${failure.name} error="${sanitizeLogValue(failure.message.slice(0, 200))}" - media-overlay range failed`,
        );
      }
      throw error;
    } finally {
      if (!sending) await this.closeBookFile(file, ids, startedAt);
    }
  }

  async streamFile(
    bookId: number,
    filePath: string,
    fileId: number | undefined,
    user: RequestUser,
  ): Promise<{ stream: NodeJS.ReadableStream; contentType: string; size: number }> {
    if (filePath.includes('..')) throw new ForbiddenException('Invalid path');
    const normalizedPath = normalizeZipPath(filePath);
    if (!normalizedPath) throw new ForbiddenException('Invalid path');

    const epubPath = await this.resolveEpubPath(bookId, fileId, user);
    const cached = await this.getCachedEntry(epubPath);
    if (!cached.validPaths.has(normalizedPath)) {
      throw new NotFoundException(`Entry not in archive: ${normalizedPath}`);
    }
    const zip = await unzipper.Open.file(epubPath);
    const entry = findEpubZipEntry(zip.files, normalizedPath);
    if (!entry) throw new NotFoundException(`Entry not in archive: ${normalizedPath}`);

    const manifestItem = cached.info.manifest.find((m) => m.href === normalizedPath);
    const contentType = manifestItem?.mediaType ?? guessContentType(normalizedPath);

    return { stream: entry.stream(), contentType, size: entry.uncompressedSize };
  }

  // The web reader always renders the original EPUB: every stored CFI is epub-DOM.
  // Precise Kobo positions are produced server-side by the kepub span codec, which
  // replaced the earlier kepub-serving mechanism (BO-249).
  private async resolveEpubPath(bookId: number, fileId: number | undefined, user: RequestUser): Promise<string> {
    return (await this.resolveEpubFile(bookId, fileId, user)).readerPath;
  }

  private async resolveEpubFile(bookId: number, fileId: number | undefined, user: RequestUser): Promise<EpubFileResolution> {
    await this.bookService.verifyBookAccess(bookId, user);

    if (fileId != null) {
      const file = await this.bookReadService.findFileById(fileId);
      if (!file || file.bookId !== bookId) throw new NotFoundException(`File ${fileId} not found for book ${bookId}`);
      if (file.format !== 'epub') throw new NotFoundException(`File ${fileId} is not an EPUB file`);
      return { fileId: file.id, absolutePath: file.absolutePath, readerPath: file.absolutePath, fileHash: file.fileHash, sizeBytes: file.sizeBytes };
    }

    const [file] = await this.bookReadService.findPrimaryFilesByBookIds([bookId]);
    if (!file || file.format !== 'epub') throw new NotFoundException(`No primary EPUB file for book ${bookId}`);
    return { fileId: null, absolutePath: file.absolutePath, readerPath: file.absolutePath, sizeBytes: file.sizeBytes };
  }

  /**
   * The bytes a Range header asks for. A header this cannot read is ignored and the whole file
   * sent, as HTTP has it; a range that reads but lies outside the file is a 416.
   */
  private parseRange(rangeHeader: string | undefined, size: number): ByteRange | 'unsatisfiable' | null {
    if (!rangeHeader) return null;
    const match = rangeHeader.match(/^bytes=(\d*)-(\d*)$/);
    if (!match) return null;
    const [, startRaw, endRaw] = match;
    if (!startRaw && !endRaw) return null;

    let start: number;
    let end: number;
    if (!startRaw) {
      const suffixLength = Number(endRaw);
      if (!Number.isSafeInteger(suffixLength)) return null;
      if (suffixLength <= 0 || size === 0) return 'unsatisfiable';
      start = Math.max(0, size - suffixLength);
      end = size - 1;
    } else {
      start = Number(startRaw);
      // An open range takes its end from the size, so it can only be past the end, not malformed.
      end = endRaw ? Number(endRaw) : Math.max(start, size - 1);
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) return null;
    if (start >= size) return 'unsatisfiable';
    return { start, end: Math.min(end, size - 1) };
  }

  /** `stats` is passed when the caller already holds the file open, so the copy checked is the one it reads. */
  private async getCachedEntry(epubPath: string, stats?: Stats): Promise<CacheEntry> {
    const stamp = copyStamp(stats ?? (await this.statBookFile(epubPath)));
    const cached = this.cache.get(epubPath);
    if (cached?.stamp === stamp) {
      cached.lastAccessed = Date.now();
      return cached;
    }
    const loads = this.loading.get(epubPath) ?? new Map<string, Promise<CacheEntry>>();
    const pending = loads.get(stamp);
    if (pending) return pending;

    const entry = this.readCopy(epubPath, stamp).then(async (built) => {
      if (await this.isCurrentCopy(epubPath, stamp)) {
        if (!this.cache.has(epubPath)) this.evict();
        this.cache.set(epubPath, built);
      }
      return built;
    });
    loads.set(stamp, entry);
    this.loading.set(epubPath, loads);
    const settle = () => {
      if (loads.get(stamp) !== entry) return;
      loads.delete(stamp);
      if (loads.size === 0 && this.loading.get(epubPath) === loads) this.loading.delete(epubPath);
    };
    entry.then(settle, settle);
    return entry;
  }

  /**
   * Whether a copy just read is the one the path names now. The parse reads the path, so a request that
   * opened the old copy just before a rename would otherwise cache the new file's contents under the old
   * copy's stamp, and the next request for the new copy would read it again. One stat per read of a copy.
   */
  private async isCurrentCopy(epubPath: string, stamp: string): Promise<boolean> {
    try {
      return copyStamp(await stat(epubPath)) === stamp;
    } catch {
      return false;
    }
  }

  private async readCopy(epubPath: string, stamp: string): Promise<CacheEntry> {
    this.logger.debug(`Parsing EPUB: ${epubPath}`);
    const info = await parseEpub(epubPath);

    const validPaths = new Set<string>(['META-INF/container.xml', normalizeZipPath(info.containerPath)]);
    for (const item of info.manifest) validPaths.add(normalizeZipPath(item.href));
    for (const path of info.optionalFiles ?? []) validPaths.add(normalizeZipPath(path));

    return { info, stamp, validPaths, lastAccessed: Date.now() };
  }

  /** A file listed but not on disk is a 404 with its code and no path, never a server error. */
  private async statBookFile(epubPath: string): Promise<Stats> {
    try {
      return await stat(epubPath);
    } catch (error) {
      throw this.missingBookFile(epubPath, error);
    }
  }

  private missingBookFile(epubPath: string, error: unknown): unknown {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code !== 'ENOENT' && code !== 'ENOTDIR') return error;
    this.logger.warn(`[epub.read] [fail] path="${sanitizeLogValue(epubPath)}" errorClass=${code} error="file not on disk" - book file is missing`);
    return new NotFoundException({
      message: 'The book file is not on disk. It may have been moved or deleted, or its library folder is not mounted.',
      errorCode: BOOK_FILE_MISSING_ERROR_CODE,
    });
  }

  private evict(): void {
    if (this.cache.size < MAX_CACHE) return;
    const oldest = [...this.cache.entries()].sort((a, b) => a[1].lastAccessed - b[1].lastAccessed)[0];
    if (oldest) this.cache.delete(oldest[0]);
  }
}
