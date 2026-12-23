import { BadRequestException, ConflictException } from '@nestjs/common';
import { Permission, READ_ALOUD_LANGUAGE_REQUIRED_ERROR } from '@bookorbit/types';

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

  describe('the read-along a new build overwrites', () => {
    const MAY_REPLACE = { id: 7, isSuperuser: false, permissions: [Permission.LibraryDeleteBooks] } as never;
    const MAY_NOT = { id: 7, isSuperuser: false, permissions: [] } as never;

    function withOutputs(outputs: { fileId: number; epubFileId: number | null }[]) {
      const files = { findReadAlongOutputs: vi.fn(() => Promise.resolve(outputs)) };
      return new ReadAlongPairBuildService({} as never, {} as never, files as never);
    }

    it('is the only read-along when it was made from another EPUB, a pair since replaced', async () => {
      await expect(withOutputs([{ fileId: 55, epubFileId: 8000 }]).staleReadAlongOf(20, 9001, MAY_REPLACE)).resolves.toBe(55);
    });

    it('is none when the person may not replace read-alongs, so a new one is added beside it', async () => {
      await expect(withOutputs([{ fileId: 55, epubFileId: 8000 }]).staleReadAlongOf(20, 9001, MAY_NOT)).resolves.toBeNull();
    });

    it('is none when the read-along is from this EPUB, of unknown origin, or one of several', async () => {
      await expect(withOutputs([{ fileId: 55, epubFileId: 9001 }]).staleReadAlongOf(20, 9001, MAY_REPLACE)).resolves.toBeNull();
      await expect(withOutputs([{ fileId: 55, epubFileId: null }]).staleReadAlongOf(20, 9001, MAY_REPLACE)).resolves.toBeNull();
      await expect(
        withOutputs([
          { fileId: 55, epubFileId: 8000 },
          { fileId: 56, epubFileId: 8001 },
        ]).staleReadAlongOf(20, 9001, MAY_REPLACE),
      ).resolves.toBeNull();
      await expect(withOutputs([]).staleReadAlongOf(20, 9001, MAY_REPLACE)).resolves.toBeNull();
    });
  });

  it('passes the read-along to overwrite on to the read-aloud service', async () => {
    const { service, readAloud } = setup({});
    await service.build({ ...SOURCE, replaceFileId: 55 }, USER);
    expect(readAloud.create).toHaveBeenCalledWith(20, { epubFileId: 9001, epubBookId: 10, replaceFileId: 55 }, USER);
  });
});
