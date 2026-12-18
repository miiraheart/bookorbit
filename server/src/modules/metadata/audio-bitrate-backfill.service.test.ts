import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { describe, expect, it, vi } from 'vitest';

import { MaintenanceTaskRegistry, type MaintenanceContext, type MaintenanceTask } from '../maintenance-runs/maintenance-task.registry';
import { AudioBitrateBackfillService } from './audio-bitrate-backfill.service';

type Row = { id: number; absolutePath: string };

function fakeRepository(batches: Row[][], total = batches.flat().length) {
  const findFilesWithoutBitrate = vi.fn<(afterId: number, limit: number) => Promise<Row[]>>();
  for (const batch of batches) findFilesWithoutBitrate.mockResolvedValueOnce(batch);
  findFilesWithoutBitrate.mockResolvedValue([]);
  return {
    countFilesWithoutBitrate: vi.fn<(afterId: number) => Promise<number>>().mockResolvedValue(total),
    findFilesWithoutBitrate,
    writeBitrate: vi.fn<(fileId: number, kbps: number) => Promise<void>>().mockResolvedValue(undefined),
  };
}

function makeService(batches: Row[][], measure = vi.fn(), marker: string | null = null) {
  const repository = fakeRepository(batches);
  const appSettings = { getValue: vi.fn().mockResolvedValue(marker), setValue: vi.fn().mockResolvedValue(undefined) };
  const tasks = new MaintenanceTaskRegistry();
  const service = new AudioBitrateBackfillService(repository as never, appSettings as never, { probeAudioBitrate: measure } as never, tasks);
  service.onModuleInit();
  return { task: tasks.get('audio-bitrate') as MaintenanceTask, appSettings, repository };
}

function context(checkpoint: Record<string, unknown> | null = null, abort = new AbortController()) {
  const report = vi.fn<MaintenanceContext['report']>().mockResolvedValue(undefined);
  return { context: { checkpoint, signal: abort.signal, report }, report, abort };
}

const dir = mkdtempSync(join(tmpdir(), 'bitrate-backfill-'));
const onDisk = (name: string) => {
  const path = join(dir, name);
  writeFileSync(path, 'audio');
  return path;
};

describe('AudioBitrateBackfillService', () => {
  it('registers itself as a maintenance task that waits after boot', () => {
    const { task } = makeService([]);
    expect(task).toMatchObject({ key: 'audio-bitrate', signature: 'v1', startDelayMs: 60_000 });
  });

  it('measures every audio file still without a bitrate, batch after batch, reporting as it goes', async () => {
    const measure = vi.fn().mockResolvedValue(64);
    const { task, repository } = makeService([[{ id: 1, absolutePath: onDisk('a.m4b') }], [{ id: 5, absolutePath: onDisk('b.mp3') }]], measure);
    const { context: ctx, report } = context();

    await expect(task.run(ctx)).resolves.toEqual({
      done: 2,
      total: 2,
      failed: 0,
      extra: { measured: 2, unmeasured: 0, missing: 0 },
      checkpoint: { afterId: 5 },
    });
    expect(repository.writeBitrate.mock.calls).toEqual([
      [1, 64],
      [5, 64],
    ]);
    expect(report).toHaveBeenCalledTimes(3);
    expect(report.mock.calls[1]![0]).toMatchObject({ done: 1, checkpoint: { afterId: 1 } });
  });

  it('counts files not on disk or not measurable without failing the run', async () => {
    const measure = vi.fn().mockResolvedValue(null);
    const { task } = makeService(
      [
        [
          { id: 1, absolutePath: join(dir, 'gone.m4b') },
          { id: 2, absolutePath: onDisk('c.mp3') },
        ],
      ],
      measure,
    );

    await expect(task.run(context().context)).resolves.toMatchObject({ failed: 0, extra: { measured: 0, unmeasured: 1, missing: 1 } });
  });

  it('keeps going past a failed file and leaves the checkpoint before it, so a retry tries it again', async () => {
    const measure = vi.fn().mockRejectedValueOnce(new Error('probe crashed')).mockResolvedValue(96);
    const { task } = makeService([[{ id: 3, absolutePath: onDisk('d.m4b') }], [{ id: 8, absolutePath: onDisk('e.m4b') }]], measure);

    await expect(task.run(context().context)).resolves.toMatchObject({ done: 2, failed: 1, checkpoint: { afterId: 2 } });
  });

  it('continues from the checkpoint of an earlier attempt', async () => {
    const { task, repository } = makeService([]);

    await task.run(context({ afterId: 40 }).context);
    expect(repository.countFilesWithoutBitrate).toHaveBeenCalledWith(40);
    expect(repository.findFilesWithoutBitrate).toHaveBeenCalledWith(40, 200);
  });

  it('stops between batches once cancelled', async () => {
    const measure = vi.fn().mockResolvedValue(64);
    const { task, repository } = makeService([[{ id: 1, absolutePath: onDisk('f.m4b') }], [{ id: 2, absolutePath: onDisk('g.m4b') }]], measure);
    const { context: ctx, report, abort } = context();
    report.mockImplementation((progress) => {
      if (progress.done === 1) abort.abort();
      return Promise.resolve();
    });

    await expect(task.run(ctx)).resolves.toMatchObject({ done: 1, checkpoint: { afterId: 1 } });
    expect(repository.findFilesWithoutBitrate).toHaveBeenCalledTimes(1);
  });

  it('leaves the rest of a batch for the next attempt when cancelled in the middle of it', async () => {
    const abort = new AbortController();
    const measure = vi.fn().mockImplementation(() => {
      abort.abort();
      return Promise.resolve(64);
    });
    const { task } = makeService(
      [
        [
          { id: 3, absolutePath: onDisk('h.m4b') },
          { id: 4, absolutePath: onDisk('i.m4b') },
          { id: 9, absolutePath: onDisk('j.m4b') },
        ],
      ],
      measure,
    );

    const result = await task.run(context(null, abort).context);
    expect(measure.mock.calls.length).toBeLessThan(3);
    expect((result.checkpoint as { afterId: number }).afterId).toBeLessThan(9);
  });

  it('reads the old settings marker as done and keeps writing it on completion', async () => {
    const { task, appSettings } = makeService([], vi.fn(), '1');

    await expect(task.legacyDone!()).resolves.toBe(true);
    await task.onCompleted!();
    expect(appSettings.setValue).toHaveBeenCalledWith('audio_bitrate_backfill', '1');
  });
});
