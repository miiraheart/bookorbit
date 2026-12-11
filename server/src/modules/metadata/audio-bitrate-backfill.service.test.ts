import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { describe, expect, it, vi } from 'vitest';

import { AudioBitrateBackfillService } from './audio-bitrate-backfill.service';

type Row = { id: number; absolutePath: string };

function fakeRepository(batches: Row[][]) {
  const findFilesWithoutBitrate = vi.fn<(afterId: number, limit: number) => Promise<Row[]>>();
  for (const batch of batches) findFilesWithoutBitrate.mockResolvedValueOnce(batch);
  findFilesWithoutBitrate.mockResolvedValue([]);
  return { findFilesWithoutBitrate, writeBitrate: vi.fn<(fileId: number, kbps: number) => Promise<void>>().mockResolvedValue(undefined) };
}

function makeService(batches: Row[][], marker: string | null = null, measure = vi.fn()) {
  const repository = fakeRepository(batches);
  const appSettings = { getValue: vi.fn().mockResolvedValue(marker), setValue: vi.fn().mockResolvedValue(undefined) };
  const metadata = { probeAudioBitrate: measure };
  const service = new AudioBitrateBackfillService(repository as never, appSettings as never, metadata as never);
  return { service, appSettings, metadata, repository, limit: repository.findFilesWithoutBitrate };
}

const dir = mkdtempSync(join(tmpdir(), 'bitrate-backfill-'));
const onDisk = (name: string) => {
  const path = join(dir, name);
  writeFileSync(path, 'audio');
  return path;
};

describe('AudioBitrateBackfillService', () => {
  it('measures every audio file still without a bitrate, batch after batch, then marks itself done', async () => {
    const measure = vi.fn().mockResolvedValue(64);
    const { service, appSettings, limit, repository } = makeService(
      [[{ id: 1, absolutePath: onDisk('a.m4b') }], [{ id: 5, absolutePath: onDisk('b.mp3') }]],
      null,
      measure,
    );

    await expect(service.run()).resolves.toEqual({ measured: 2, unmeasured: 0, missing: 0, failed: 0 });
    expect(measure).toHaveBeenCalledWith(join(dir, 'a.m4b'));
    expect(measure).toHaveBeenCalledWith(join(dir, 'b.mp3'));
    expect(limit).toHaveBeenCalledTimes(3);
    expect(repository.writeBitrate.mock.calls).toEqual([
      [1, 64],
      [5, 64],
    ]);
    expect(appSettings.setValue).toHaveBeenCalledWith('audio_bitrate_backfill', '1');
  });

  it('leaves a file that is not on disk alone and still finishes', async () => {
    const measure = vi.fn();
    const { service, appSettings } = makeService([[{ id: 1, absolutePath: join(dir, 'gone.m4b') }]], null, measure);

    await expect(service.run()).resolves.toEqual({ measured: 0, unmeasured: 0, missing: 1, failed: 0 });
    expect(measure).not.toHaveBeenCalled();
    expect(appSettings.setValue).toHaveBeenCalledWith('audio_bitrate_backfill', '1');
  });

  it('counts a file no reader can measure without holding the run open', async () => {
    const measure = vi.fn().mockResolvedValue(null);
    const { service, appSettings } = makeService(
      [
        [
          { id: 1, absolutePath: onDisk('c.mp3') },
          { id: 2, absolutePath: onDisk('d.mp3') },
        ],
      ],
      null,
      measure,
    );

    await expect(service.run()).resolves.toMatchObject({ unmeasured: 2, failed: 0 });
    expect(appSettings.setValue).toHaveBeenCalled();
  });

  it('tries again at the next start when the run itself failed', async () => {
    const measure = vi.fn().mockRejectedValue(new Error('connection lost'));
    const { service, appSettings } = makeService([[{ id: 1, absolutePath: onDisk('e.m4b') }]], null, measure);

    await expect(service.run()).resolves.toMatchObject({ failed: 1 });
    expect(appSettings.setValue).not.toHaveBeenCalled();
  });

  it('does nothing once done', async () => {
    const measure = vi.fn();
    const { service, limit } = makeService([[{ id: 1, absolutePath: onDisk('f.m4b') }]], '1', measure);

    await expect(service.run()).resolves.toEqual({ measured: 0, unmeasured: 0, missing: 0, failed: 0 });
    expect(limit).not.toHaveBeenCalled();
    expect(measure).not.toHaveBeenCalled();
  });
});
