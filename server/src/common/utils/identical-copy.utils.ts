export interface CopyFile {
  role: string;
  fileHash: string | null;
  sizeBytes: number | null;
}

export const isReadableFile = (file: Pick<CopyFile, 'role'>): boolean => file.role !== 'cover' && file.role !== 'metadata';

/**
 * Whether `moving` can take the place of `copy` without losing a file: every readable file of the
 * copy is among its own. The hash samples a file, so the size has to agree as well.
 */
export function isIdenticalCopy(moving: readonly CopyFile[], copy: readonly CopyFile[]): boolean {
  const key = (file: CopyFile) => (file.fileHash && file.sizeBytes !== null ? `${file.fileHash}:${file.sizeBytes}` : null);
  const held = new Set(moving.filter(isReadableFile).map(key));
  const readable = copy.filter(isReadableFile);
  return readable.length > 0 && readable.every((file) => key(file) !== null && held.has(key(file)));
}
