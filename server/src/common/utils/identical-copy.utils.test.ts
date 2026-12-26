import { describe, expect, it } from 'vitest';

import { isIdenticalCopy } from './identical-copy.utils';

describe('isIdenticalCopy', () => {
  const file = (fileHash: string | null, sizeBytes = 100, role = 'content') => ({ fileHash, sizeBytes, role });

  it('accepts a copy whose readable files are all in the moving book', () => {
    expect(isIdenticalCopy([file('a'), file('b')], [file('a'), file('cover', 5, 'cover')])).toBe(true);
  });

  it.each([
    ['holds another file', [file('a'), file('b')]],
    ['holds a file that was never hashed', [file('a'), file(null)]],
    ['holds another supplement', [file('a'), file('s', 10, 'supplement')]],
    ['agrees on the hash but not on the size', [file('a', 200)]],
    ['holds no readable file', [file('cover', 5, 'cover')]],
  ])('refuses a copy that %s', (_name, copy) => {
    expect(isIdenticalCopy([file('a')], copy)).toBe(false);
  });
});
