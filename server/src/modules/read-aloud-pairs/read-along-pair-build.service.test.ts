import { BadRequestException, ConflictException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { READ_ALOUD_LANGUAGE_REQUIRED_ERROR } from '@bookorbit/types';

import { autoBuildRefusalCode, ReadAlongPairBuildService } from './read-along-pair-build.service';

const USER = { id: 7 } as never;
const SOURCE = { audiobookBookId: 20, ebookBookId: 10, ebookFileId: 9001 };

function setup(preferences: { autoBuildPairs?: boolean; defaultGranularity?: 'word' | 'sentence' }) {
  const readAloud = { create: vi.fn(() => ({ id: 'job-1' })), reportRefusedBuild: vi.fn(() => Promise.resolve()) };
  const prefs = { getReadAloudPreferences: vi.fn(() => ({ defaultLanguage: null, ...preferences })) };
  const files = { findReadAlongOutputs: vi.fn(() => Promise.resolve([{ epubFileId: 9001 }])) };
  const rows: {
    id: number;
    userId: number;
    status: string;
    readAlongJobId: string | null;
    errorCode: string | null;
    dismissedAt: Date | null;
    createdAt?: Date;
  }[] = [];
  const attempts = {
    rows,
    start: vi.fn((userId: number) => {
      const row = { id: rows.length + 1, userId, status: 'running', readAlongJobId: null, errorCode: null, dismissedAt: null, createdAt: new Date() };
      rows.push(row);
      return Promise.resolve(row);
    }),
    complete: vi.fn((id: number, jobId: string) => {
      Object.assign(
        rows.find((row) => row.id === id)!,
        { status: 'completed', readAlongJobId: jobId },
      );
      return Promise.resolve();
    }),
    fail: vi.fn((id: number, errorCode: string) => {
      Object.assign(
        rows.find((row) => row.id === id)!,
        { status: 'failed', errorCode },
      );
      return Promise.resolve();
    }),
    failInterrupted: vi.fn((before: Date) => {
      const running = rows.filter((row) => row.status === 'running' && (row.createdAt ?? new Date(0)) < before);
      for (const row of running) Object.assign(row, { status: 'failed', errorCode: 'interrupted' });
      return Promise.resolve(running.map((row) => row.userId));
    }),
    dismiss: vi.fn((id: number) => {
      const row = rows.find((candidate) => candidate.id === id && candidate.status === 'failed' && !candidate.dismissedAt);
      if (row) row.dismissedAt = new Date();
      return Promise.resolve(row ?? null);
    }),
  };
  const jobChanges = { notify: vi.fn() };
  const service = new ReadAlongPairBuildService(readAloud as never, prefs as never, files as never, attempts as never, jobChanges as never);
  return { service, readAloud, attempts, jobChanges };
}

afterEach(() => {
  vi.restoreAllMocks();
});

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
    readAloud.create.mockRejectedValueOnce(new BadRequestException({ message: 'not supported', errorCode: 'unsupported_language' }));
    await service.buildIfAutomatic(SOURCE, USER);
    expect(readAloud.reportRefusedBuild).not.toHaveBeenCalled();
  });

  it('knows a read-along already made from the paired EPUB, and only from that one', async () => {
    const { service } = setup({});
    await expect(service.hasReadAlongFrom(20, 9001)).resolves.toBe(true);
    await expect(service.hasReadAlongFrom(20, 9002)).resolves.toBe(false);
  });

  it('records no try while the setting is off', async () => {
    const { service, attempts } = setup({});
    await service.buildIfAutomatic(SOURCE, USER);
    expect(attempts.start).not.toHaveBeenCalled();
  });

  it('records a try that queued the read-along as completed, with its job, and tells the Jobs page', async () => {
    const { service, attempts, jobChanges } = setup({ autoBuildPairs: true });
    await service.buildIfAutomatic(SOURCE, USER);
    expect(attempts.start).toHaveBeenCalledWith(7, 20, 10);
    expect(attempts.rows[0]).toMatchObject({ status: 'completed', readAlongJobId: 'job-1' });
    expect(jobChanges.notify).toHaveBeenCalledTimes(2);
    expect(jobChanges.notify).toHaveBeenCalledWith({ type: 'read-along-auto-build', ownerId: 7, state: true });
  });

  it('records a refused try as failed with a code the Jobs page words', async () => {
    const { service, readAloud, attempts } = setup({ autoBuildPairs: true });
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    readAloud.create.mockRejectedValueOnce(new ServiceUnavailableException('down'));
    await service.buildIfAutomatic(SOURCE, USER);
    readAloud.create.mockRejectedValueOnce(new Error('boom'));
    await service.buildIfAutomatic(SOURCE, USER);
    expect(attempts.rows.map((row) => [row.status, row.errorCode])).toEqual([
      ['failed', 'worker-unavailable'],
      ['failed', 'error'],
    ]);
  });

  it('names every refusal by a stable code', () => {
    expect(autoBuildRefusalCode(new ConflictException('busy'))).toBe('job-active');
    expect(autoBuildRefusalCode(new ServiceUnavailableException('down'))).toBe('worker-unavailable');
    expect(autoBuildRefusalCode(new BadRequestException({ message: 'x', errorCode: READ_ALOUD_LANGUAGE_REQUIRED_ERROR }))).toBe('language-required');
    expect(autoBuildRefusalCode(new BadRequestException({ message: 'not supported', errorCode: 'unsupported_language' }))).toBe(
      'unsupported-language',
    );
    expect(autoBuildRefusalCode(new BadRequestException('QuartzNet15x5 does not support language "ja"'))).toBe('refused');
    expect(autoBuildRefusalCode(new BadRequestException('Select an EPUB source'))).toBe('refused');
    expect(autoBuildRefusalCode(new Error('boom'))).toBe('error');
  });

  it('still queues the read-along when its row cannot be written', async () => {
    const { service, readAloud, attempts } = setup({ autoBuildPairs: true });
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    attempts.start.mockRejectedValueOnce(new Error('table missing'));
    await service.buildIfAutomatic(SOURCE, USER);
    expect(readAloud.create).toHaveBeenCalled();
    expect(attempts.complete).not.toHaveBeenCalled();
  });

  it('keeps a queued read-along as queued when closing its row fails', async () => {
    const { service, attempts } = setup({ autoBuildPairs: true });
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    attempts.complete.mockRejectedValueOnce(new Error('db down'));
    await service.buildIfAutomatic(SOURCE, USER);
    expect(attempts.fail).not.toHaveBeenCalled();
  });

  it('fails a try whose closing write was lost once it is older than any try takes, when the next one starts', async () => {
    const { service, attempts } = setup({ autoBuildPairs: true });
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    attempts.rows.push({
      id: 1,
      userId: 7,
      status: 'running',
      readAlongJobId: null,
      errorCode: null,
      dismissedAt: null,
      createdAt: new Date(Date.now() - 16 * 60_000),
    });
    attempts.rows.push({ id: 2, userId: 8, status: 'running', readAlongJobId: null, errorCode: null, dismissedAt: null, createdAt: new Date() });
    await service.buildIfAutomatic(SOURCE, USER);
    expect(attempts.rows.map((row) => [row.id, row.status, row.errorCode])).toEqual([
      [1, 'failed', 'interrupted'],
      [2, 'running', null],
      [3, 'completed', null],
    ]);
  });

  it('at boot, fails only the tries made before this server started', async () => {
    const { service, attempts } = setup({ autoBuildPairs: true });
    attempts.rows.push({ id: 1, userId: 7, status: 'running', readAlongJobId: null, errorCode: null, dismissedAt: null, createdAt: new Date(0) });
    await new Promise((resolve) => setTimeout(resolve, 2));
    attempts.rows.push({ id: 2, userId: 8, status: 'running', readAlongJobId: null, errorCode: null, dismissedAt: null, createdAt: new Date() });
    await service.onApplicationBootstrap();
    expect(attempts.rows.map((row) => row.status)).toEqual(['failed', 'running']);
  });

  it('marks a try left running by a stopped server as failed at boot, and dismisses a failed one', async () => {
    const { service, attempts, jobChanges } = setup({});
    attempts.rows.push({ id: 1, userId: 7, status: 'running', readAlongJobId: null, errorCode: null, dismissedAt: null });
    await service.onApplicationBootstrap();
    expect(attempts.rows[0]).toMatchObject({ status: 'failed', errorCode: 'interrupted' });
    expect(jobChanges.notify).toHaveBeenCalledWith({ type: 'read-along-auto-build', ownerId: 7, state: true });
    expect(await service.dismiss(1)).toMatchObject({ id: 1 });
    expect(await service.dismiss(1)).toBeNull();
  });
});
