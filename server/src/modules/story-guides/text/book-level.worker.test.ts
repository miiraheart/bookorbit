import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import golden from '../test-fixtures/boule-de-suif.level-profile.json';
import { BookTextService } from './book-text.service';

describe('Level text through the text worker', () => {
  it('reads a book in a worker under the shared cap and hands back only its profile', async () => {
    const texts = new BookTextService({ maxConcurrentWorkers: 1 });

    const level = await texts.readLevelText(join(__dirname, '..', 'test-fixtures', 'boule-de-suif.epub'));

    expect(level.profile.words).toBe(golden.words);
    expect(level.profile.tokens).toBeInstanceOf(Map);
    expect(level.profile.tokens.size).toBe(golden.distinct);
    expect(level.failedSections).toBe(0);
  }, 60_000);

  it('refuses a missing file before any worker starts', async () => {
    await expect(new BookTextService({ maxConcurrentWorkers: 1 }).readLevelText('/nowhere/book.epub')).rejects.toMatchObject({
      reason: 'unreadable',
    });
  });
});
