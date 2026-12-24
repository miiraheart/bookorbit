import { BadRequestException, ConflictException } from '@nestjs/common';
import { READ_ALOUD_LANGUAGE_REQUIRED_ERROR } from '@bookorbit/types';

import { ReadAlongPairBuildService } from './read-along-pair-build.service';

const USER = { id: 7 } as never;
const SOURCE = { audiobookBookId: 20, ebookBookId: 10, ebookFileId: 9001 };

function setup(preferences: { autoBuildPairs?: boolean; defaultGranularity?: 'word' | 'sentence' }) {
  const readAloud = { create: vi.fn(() => ({ id: 'job-1' })), reportRefusedBuild: vi.fn(() => Promise.resolve()) };
  const prefs = { getReadAloudPreferences: vi.fn(() => ({ defaultLanguage: null, ...preferences })) };
  const files = { findReadAlongOutputs: vi.fn(() => Promise.resolve([{ epubFileId: 9001 }])) };
  return { service: new ReadAlongPairBuildService(readAloud as never, prefs as never, files as never), readAloud };
}

describe('ReadAlongPairBuildService', () => {
  it('builds nothing for a new pair while the setting is off, which it is by default', async () => {
    const { service, readAloud } = setup({});
    await service.buildIfAutomatic(SOURCE, USER);
    expect(readAloud.create).not.toHaveBeenCalled();
  });

  it('queues the read-along from the paired EPUB with the user highlighting default when it is on', async () => {
    const { service, readAloud } = setup({ autoBuildPairs: true, defaultGranularity: 'word' });
    await service.buildIfAutomatic(SOURCE, USER);
    expect(readAloud.create).toHaveBeenCalledWith(20, { epubFileId: 9001, epubBookId: 10, granularity: 'word' }, USER);
  });

  it('never fails the pairing when the read-along cannot be queued', async () => {
    const { service, readAloud } = setup({ autoBuildPairs: true });
    readAloud.create.mockRejectedValueOnce(new ConflictException('busy'));
    await expect(service.buildIfAutomatic(SOURCE, USER)).resolves.toBeUndefined();
    readAloud.create.mockRejectedValueOnce(new Error('boom'));
    await expect(service.buildIfAutomatic(SOURCE, USER)).resolves.toBeUndefined();
  });

  it('tells the person who paired when the read-along could not start for want of a language', async () => {
    const { service, readAloud } = setup({ autoBuildPairs: true });
    readAloud.create.mockRejectedValueOnce(new BadRequestException({ message: 'no language', errorCode: READ_ALOUD_LANGUAGE_REQUIRED_ERROR }));
    await expect(service.buildIfAutomatic(SOURCE, USER)).resolves.toBeUndefined();
    expect(readAloud.reportRefusedBuild).toHaveBeenCalledWith(20, 'language_required', USER);
  });

  it('says nothing for a refusal the person cannot act on from here', async () => {
    const { service, readAloud } = setup({ autoBuildPairs: true });
    readAloud.create.mockRejectedValueOnce(new ConflictException('busy'));
    await service.buildIfAutomatic(SOURCE, USER);
    readAloud.create.mockRejectedValueOnce(new BadRequestException('QuartzNet15x5 does not support language "ja"'));
    await service.buildIfAutomatic(SOURCE, USER);
    expect(readAloud.reportRefusedBuild).not.toHaveBeenCalled();
  });

  it('knows a read-along already made from the paired EPUB, and only from that one', async () => {
    const { service } = setup({});
    await expect(service.hasReadAlongFrom(20, 9001)).resolves.toBe(true);
    await expect(service.hasReadAlongFrom(20, 9002)).resolves.toBe(false);
  });

  it('counts any read-along of the book when no EPUB is named', async () => {
    const { service } = setup({});
    await expect(service.hasReadAlongFrom(20, null)).resolves.toBe(true);
  });
});
