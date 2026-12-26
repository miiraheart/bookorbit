import { createHash, type Hash } from 'crypto';
import { createReadStream, type BigIntStats } from 'fs';
import { link, lstat, mkdir, open, readdir, rename as fsRename, rmdir, stat, unlink, type FileHandle } from 'fs/promises';
import { dirname, isAbsolute, join, normalize, relative, sep } from 'path';
import { Writable } from 'stream';
import { pipeline } from 'stream/promises';

export const MAX_PATH_LENGTH = 4096;

/** The destination was taken, possibly by a writer that got there first. Nothing was changed. */
export class FileDestinationExistsError extends Error {
  constructor(absolutePath: string) {
    super(`The destination already exists: ${absolutePath}`);
    this.name = 'FileDestinationExistsError';
  }
}

/** Errors that mean this file cannot be hard linked here, though it may still be renamed or copied. */
export const LINK_UNAVAILABLE_CODES: ReadonlySet<string> = new Set(['EXDEV', 'EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EMLINK']);

export interface MovedFileStat {
  ino: bigint;
  sizeBytes: number;
  mtime: Date;
}

export interface MoveFileOutcome {
  crossDevice: boolean;
  stat: MovedFileStat;
}

function errorCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : undefined;
}

export function isCrossDeviceError(error: unknown): boolean {
  return errorCode(error) === 'EXDEV';
}

export function isMissingPathError(error: unknown): boolean {
  return errorCode(error) === 'ENOENT';
}

/**
 * True when `candidate` resolves inside `root`. Mirrors the containment idiom used
 * by the path policy and rename services: purely lexical, so callers that accept
 * user-supplied roots must also canonicalize symlinks separately.
 */
export function isInsideRoot(root: string, candidate: string): boolean {
  const rel = relative(normalize(root), normalize(candidate));
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/** Undoes a placement, and leaves the path alone when another file has taken it since. */
async function unlinkIfSame(absolutePath: string, expected: BigIntStats): Promise<void> {
  const current = await lstat(absolutePath, { bigint: true }).catch(() => null);
  if (current?.dev === expected.dev && current.ino === expected.ino) await unlink(absolutePath).catch(() => {});
}

/** Creates the file, which reserves its name against every other writer. */
async function createExclusive(absolutePath: string): Promise<FileHandle> {
  try {
    return await open(absolutePath, 'wx');
  } catch (error) {
    if (errorCode(error) === 'EEXIST') throw new FileDestinationExistsError(absolutePath);
    throw error;
  }
}

/**
 * Renames one file within a filesystem and refuses a taken destination, which `rename` alone
 * silently replaces. A hard link is the check and the placement in one step. Fails with EXDEV,
 * and nothing changed, when the file has to be copied instead.
 */
export async function renameExclusive(from: string, to: string): Promise<void> {
  const source = await lstat(from, { bigint: true });
  try {
    await link(from, to);
  } catch (error) {
    const code = errorCode(error);
    if (code === 'EEXIST') throw new FileDestinationExistsError(to);
    if (code === 'EXDEV' || !code || !LINK_UNAVAILABLE_CODES.has(code)) throw error;
    await renameOverReservation(from, to);
    return;
  }

  // A pooled filesystem can answer a link across its disks with a symlink back to the source.
  if (!source.isSymbolicLink() && (await lstat(to)).isSymbolicLink()) {
    await unlink(to);
    throw Object.assign(new Error(`Cannot link across devices: ${to}`), { code: 'EXDEV' });
  }

  try {
    await unlink(from);
  } catch (error) {
    // Without the old name, the new one may be the only one left.
    if (isMissingPathError(error)) return;
    await unlinkIfSame(to, source);
    throw error;
  }
}

/** For filesystems without hard links: the rename then only replaces the empty file made here. */
async function renameOverReservation(from: string, to: string): Promise<void> {
  const handle = await createExclusive(to);
  let reservation: BigIntStats;
  try {
    reservation = await handle.stat({ bigint: true });
  } finally {
    await handle.close();
  }
  try {
    await fsRename(from, to);
  } catch (error) {
    await unlinkIfSame(to, reservation);
    throw error;
  }
}

/** Full-content hash. Deliberately not the scanner's sampled hash: this verifies copies. */
export async function computeContentHash(absolutePath: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(absolutePath), hashSink(hash));
  return hash.digest('hex');
}

function hashSink(hash: Hash): Writable {
  return new Writable({
    write(chunk: Buffer, _encoding, callback) {
      hash.update(chunk);
      callback();
    },
  });
}

/** Called with the bytes copied so far while a file crosses filesystems. */
export type CopyProgress = (copiedBytes: number) => void;

async function copyWithSourceHash(from: string, to: FileHandle, onProgress?: CopyProgress): Promise<{ hash: string; bytes: number }> {
  const hash = createHash('sha256');
  let bytes = 0;
  await pipeline(
    createReadStream(from),
    async function* (source: AsyncIterable<Buffer>) {
      for await (const chunk of source) {
        hash.update(chunk);
        bytes += chunk.length;
        onProgress?.(bytes);
        yield chunk;
      }
    },
    to.createWriteStream(),
  );
  return { hash: hash.digest('hex'), bytes };
}

/** Flush the destination to disk so the source can be unlinked without risking the only copy. */
async function fsyncPath(absolutePath: string): Promise<void> {
  const handle = await open(absolutePath, 'r+');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function statMoved(absolutePath: string): Promise<MovedFileStat> {
  const info = await stat(absolutePath, { bigint: true });
  return {
    ino: info.ino,
    sizeBytes: Number(info.size),
    mtime: new Date(Number(info.mtimeMs)),
  };
}

/**
 * Copies across filesystems and proves the copy before anyone may unlink the source: the source
 * must keep its size and mtime for the whole copy, the destination must hash to the bytes read, and
 * the destination is flushed to disk. A taken destination is refused. Any other failure removes the
 * partial destination and leaves the source untouched.
 */
async function copyVerified(from: string, to: string, onProgress?: CopyProgress): Promise<void> {
  const before = await stat(from, { bigint: true });
  const handle = await createExclusive(to);
  let created: BigIntStats | null = null;
  try {
    created = await handle.stat({ bigint: true });
    const copied = await copyWithSourceHash(from, handle, onProgress);
    const after = await stat(from, { bigint: true });
    if (after.size !== before.size || after.mtimeNs !== before.mtimeNs || BigInt(copied.bytes) !== before.size) {
      throw new Error(`Copy verification failed: source changed during the copy of ${from}`);
    }
    const destinationHash = await computeContentHash(to);
    if (destinationHash !== copied.hash) {
      throw new Error(`Copy verification failed: destination hash does not match source for ${from}`);
    }
    await fsyncPath(to);
  } catch (error) {
    await handle.close().catch(() => {});
    if (created) await unlinkIfSame(to, created);
    throw error;
  }
}

/**
 * Moves one file, never over an existing one, preferring a rename so the inode (and therefore the scanner's move
 * detection) is preserved. Falls back to a verified copy + unlink when the destination
 * lives on another filesystem, which mergerfs and multi-volume setups hit routinely.
 */
export async function moveFile(from: string, to: string, onProgress?: CopyProgress): Promise<MoveFileOutcome> {
  await mkdir(dirname(to), { recursive: true });

  try {
    await renameExclusive(from, to);
    return { crossDevice: false, stat: await statMoved(to) };
  } catch (error) {
    if (!isCrossDeviceError(error)) throw error;
  }

  await copyVerified(from, to, onProgress);
  const movedStat = await statMoved(to);
  await unlink(from);
  return { crossDevice: true, stat: movedStat };
}

/** Restores a file to its original location during rollback, with the same verified copy as `moveFile`. */
export async function moveFileBack(from: string, to: string): Promise<void> {
  await mkdir(dirname(to), { recursive: true });
  try {
    await renameExclusive(from, to);
    return;
  } catch (error) {
    if (!isCrossDeviceError(error)) throw error;
  }
  await copyVerified(from, to);
  await unlink(from);
}

/** Removes the directory when empty, plus one parent level, matching rename cleanup. */
export async function removeEmptyDirs(directory: string, stopAtRoot: string): Promise<void> {
  let current = normalize(directory);
  for (let level = 0; level < 2; level++) {
    if (!isInsideRoot(stopAtRoot, current)) return;
    try {
      const entries = await readdir(current);
      if (entries.length > 0) return;
      await rmdir(current);
    } catch {
      return;
    }
    current = dirname(current);
  }
}

/**
 * Every path a move touches, for `SelfWriteRegistry`. Unlike the rename service's builder this
 * spans several library roots, since a cross-library move or a cross-root merge writes under each.
 * Ancestor directories are included because directory events are watched too.
 */
export function buildSuppressionPaths(input: {
  sourcePaths: string[];
  targetPaths: string[];
  sourceFolderPath: string;
  targetFolderPath: string;
  roots: string[];
}): string[] {
  const paths = new Set<string>();
  const roots = input.roots.map((root) => normalize(root));

  const addWithAncestors = (rawPath: string): void => {
    const owningRoot = roots.find((root) => isInsideRoot(root, rawPath));
    if (!owningRoot) return;

    let current = normalize(rawPath);
    while (isInsideRoot(owningRoot, current)) {
      paths.add(current);
      current = dirname(current);
    }
  };

  for (const path of [...input.sourcePaths, ...input.targetPaths, input.sourceFolderPath, input.targetFolderPath]) {
    addWithAncestors(path);
  }

  return [...paths];
}

/**
 * Appends a numeric suffix to the last path segment, before the extension when one
 * is given. Used to resolve destination collisions under the "keep both" policy.
 */
export function withCollisionSuffix(absolutePath: string, attempt: number, extension: string): string {
  const directory = dirname(absolutePath);
  const base = absolutePath.slice(directory.length + 1);
  const hasExtension = extension.length > 0 && base.toLowerCase().endsWith(extension.toLowerCase());
  const splitAt = hasExtension ? base.length - extension.length : base.length;
  // Keep the original casing of the extension: on a case-sensitive filesystem
  // rewriting it would change which file the path refers to.
  return join(directory, `${base.slice(0, splitAt)} (${attempt})${base.slice(splitAt)}`);
}

export async function pathExists(absolutePath: string): Promise<boolean> {
  try {
    await stat(absolutePath);
    return true;
  } catch {
    return false;
  }
}
