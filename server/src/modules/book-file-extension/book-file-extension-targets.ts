import { readdir } from 'fs/promises';
import { basename, dirname, join } from 'path';

import { CONTENT_PROBLEM_REAL_FORMAT, type BookFileContentProblem, type BookFileExtensionTargetFormat } from '@bookorbit/types';

import { pathExists } from '../../common/utils/file-move.utils';
import { kindleFormatOf } from '../reader/epub/epub-file-inspection';

const EPUB_SUFFIX = /(\.kepub)?\.epub$/i;

/** The same folder and name with the real extension; `book.kepub.epub` loses both parts. Null when the name does not end in `.epub`. */
export function renamedPath(absolutePath: string, format: BookFileExtensionTargetFormat): string | null {
  const name = basename(absolutePath);
  if (!EPUB_SUFFIX.test(name)) return null;
  return join(dirname(absolutePath), `${name.replace(EPUB_SUFFIX, '')}.${format}`);
}

/** The extension this file should have, read from its bytes for a Kindle file; null when no rename fixes the problem. */
export async function targetFormatFor(absolutePath: string, problem: BookFileContentProblem): Promise<BookFileExtensionTargetFormat | null> {
  const format = CONTENT_PROBLEM_REAL_FORMAT[problem];
  if (format !== 'mobi') return format ?? null;
  return kindleFormatOf(absolutePath);
}

/** The lower-cased names in each folder, read once per folder by whoever shares the map. */
export type FolderListings = Map<string, Promise<Set<string>>>;

/**
 * Whether a name is already used in the folder, ignoring case: on a case-insensitive share two
 * names that differ only by case are one file, and a rename onto it would replace it. A shared
 * `listings` map reads each folder once across many checks.
 */
export async function nameTakenOnDisk(targetPath: string, listings?: FolderListings): Promise<boolean> {
  if (await pathExists(targetPath)) return true;
  const folder = dirname(targetPath);
  let names = listings?.get(folder);
  if (!names) {
    names = readdir(folder)
      .then((entries) => new Set(entries.map((entry) => entry.toLowerCase())))
      .catch(() => new Set<string>());
    listings?.set(folder, names);
  }
  return (await names).has(basename(targetPath).toLowerCase());
}

/** A library that names the formats it takes and leaves this one out would stop seeing the file. */
export function formatAllowed(allowedFormats: string[], format: string): boolean {
  return allowedFormats.length === 0 || allowedFormats.map((entry) => entry.toLowerCase()).includes(format);
}
