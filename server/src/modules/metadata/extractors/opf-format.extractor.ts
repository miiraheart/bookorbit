import { constants } from 'fs';
import { open, readFile, realpath } from 'fs/promises';
import path from 'path';

import { isInsideRoot } from '../../../common/utils/file-move.utils';
import { parseOpf } from '../lib/opf-parser';
import type { FormatExtractOptions, FormatExtractor, ParsedBookData } from './format-extractor.interface';
import { hasOpfMetadata, mapOpfMetadata } from './opf-metadata.mapper';

const MAX_SIDECAR_COVER_BYTES = 32 * 1024 * 1024;

export class OpfFormatExtractor implements FormatExtractor {
  async extract(absolutePath: string, options?: FormatExtractOptions): Promise<ParsedBookData | null> {
    const xml = await readFile(absolutePath, 'utf8');
    const metadata = parseOpf(xml);
    if (!hasOpfMetadata(metadata)) return null;

    const cover = metadata.coverHref && options?.cover !== false ? await readSidecarCover(path.dirname(absolutePath), metadata.coverHref) : null;
    return mapOpfMetadata(metadata, cover);
  }
}

/** The .opf file comes with the book, so its cover path may name only a picture in the folder of the book. */
async function readSidecarCover(folder: string, href: string): Promise<Buffer | null> {
  try {
    const [root, coverPath] = await Promise.all([realpath(folder), realpath(path.resolve(folder, href))]);
    if (!isInsideRoot(root, coverPath)) return null;

    // Without O_NONBLOCK, opening a named pipe waits for a writer that never comes.
    const file = await open(coverPath, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const info = await file.stat();
      if (!info.isFile() || info.size > MAX_SIDECAR_COVER_BYTES) return null;
      return await file.readFile();
    } finally {
      await file.close();
    }
  } catch {
    return null;
  }
}
