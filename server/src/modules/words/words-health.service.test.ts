import { Logger } from '@nestjs/common';

import type { WordsHealthCheckRow } from '../../db/schema';
import { ReversoUnavailableError } from './reverso/reverso.pacer';
import { WordsHealthService } from './words-health.service';

/** The check rows in memory, with the one-running rule the unique index keeps in the database. */
function fakeChecks() {
  const rows: WordsHealthCheckRow[] = [];
  return {
    rows,
    start: vi.fn((trigger: 'schedule' | 'retry') => {
      if (rows.some((row) => row.status === 'running')) return Promise.resolve(null);
      const row: WordsHealthCheckRow = {
        id: rows.length + 1,
        trigger,
        status: 'running',
        errorCode: null,
        createdAt: new Date(),
        finishedAt: null,
        dismissedAt: null,
      };
      rows.push(row);
      return Promise.resolve(row);
    }),
    complete: vi.fn((id: number) => {
      Object.assign(
        rows.find((row) => row.id === id)!,
        { status: 'completed', finishedAt: new Date() },
      );
      return Promise.resolve();
    }),
    fail: vi.fn((id: number, errorCode: string) => {
      Object.assign(
        rows.find((row) => row.id === id)!,
        { status: 'failed', errorCode, finishedAt: new Date() },
      );
      return Promise.resolve();
    }),
    failInterrupted: vi.fn((before: Date) => {
      const left = rows.filter((row) => row.status === 'running' && row.createdAt < before);
      for (const row of left) Object.assign(row, { status: 'failed', errorCode: 'interrupted', finishedAt: new Date() });
      return Promise.resolve(left.length);
    }),
    dismissFailed: vi.fn((id: number) => {
      const row = rows.find((candidate) => candidate.id === id && candidate.status === 'failed' && candidate.dismissedAt === null);
      if (row) row.dismissedAt = new Date();
      return Promise.resolve(row ?? null);
    }),
    prune: vi.fn(() => Promise.resolve(0)),
    activeAdminIds: vi.fn(() => Promise.resolve([1, 4])),
  };
}

function setup(answer: () => Promise<{ translations: unknown[] }>) {
  const checks = fakeChecks();
  const reverso = { translateWord: vi.fn(answer) };
  const push = { sendToUsers: vi.fn(() => Promise.resolve({})) };
  const changes = { notify: vi.fn() };
  const service = new WordsHealthService(reverso as never, push as never, checks as never, changes as never);
  return { service, checks, reverso, push, changes };
}

const answers = () => Promise.resolve({ translations: [{ text: 'house' }] });

afterEach(() => vi.restoreAllMocks());

describe('WordsHealthService', () => {
  it('records a check that Reverso answered as completed, tells the Jobs page, and pushes nothing', async () => {
    const { service, checks, push, changes } = setup(answers);
    expect(await service.dailyCheck()).toBe(true);
    expect(checks.rows).toMatchObject([{ trigger: 'schedule', status: 'completed', errorCode: null }]);
    expect(push.sendToUsers).not.toHaveBeenCalled();
    expect(changes.notify).toHaveBeenCalledWith({ type: 'words-health', ownerId: null, state: true });
  });

  it('fails a check Reverso did not answer with a stable code, and pushes the admins', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { service, checks, push } = setup(() => Promise.reject(new ReversoUnavailableError('blocked')));
    expect(await service.dailyCheck()).toBe(false);
    expect(checks.rows).toMatchObject([{ status: 'failed', errorCode: 'unavailable' }]);
    expect(push.sendToUsers).toHaveBeenCalledWith([expect.objectContaining({ userId: 1 }), expect.objectContaining({ userId: 4 })]);
  });

  it('fails a check where a known word came back with no translation, and any other error as error', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const empty = setup(() => Promise.resolve({ translations: [] }));
    await empty.service.dailyCheck();
    expect(empty.checks.rows[0]).toMatchObject({ status: 'failed', errorCode: 'no-translation' });
    const broken = setup(() => Promise.reject(new Error('socket hang up')));
    await broken.service.dailyCheck();
    expect(broken.checks.rows[0]).toMatchObject({ status: 'failed', errorCode: 'error' });
  });

  it('never runs two checks at once: one asked for while another runs is not started', async () => {
    let release: () => void = () => undefined;
    const { service, checks, reverso } = setup(() => new Promise((resolve) => (release = () => resolve({ translations: [{}] }))));
    const first = service.dailyCheck();
    await vi.waitFor(() => expect(checks.rows).toHaveLength(1));
    expect(await service.dailyCheck()).toBe(false);
    expect(reverso.translateWord).toHaveBeenCalledTimes(1);
    release();
    expect(await first).toBe(true);
    expect(checks.rows).toHaveLength(1);
  });

  it('at boot, fails only the checks a stopped server left running, never one started since', async () => {
    const { service, checks, changes } = setup(answers);
    checks.rows.push({ id: 9, trigger: 'schedule', status: 'running', errorCode: null, createdAt: new Date(0), finishedAt: null, dismissedAt: null });
    await service.onApplicationBootstrap();
    expect(checks.failInterrupted).toHaveBeenCalledWith(expect.any(Date));
    expect(checks.failInterrupted.mock.calls[0]![0].getTime()).toBeLessThanOrEqual(Date.now());
    expect(checks.rows[0]).toMatchObject({ status: 'failed', errorCode: 'interrupted' });
    expect(changes.notify).toHaveBeenCalledWith({ type: 'words-health', ownerId: null, state: true });
  });

  it('retries a failed check: it leaves Failed and a new check runs; anything else is not retried', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    let fail = true;
    const { service, checks } = setup(() => (fail ? Promise.reject(new ReversoUnavailableError('blocked')) : answers()));
    await service.dailyCheck();
    fail = false;
    expect(await service.retry(1)).toMatchObject({ id: 1 });
    await vi.waitFor(() => expect(checks.rows[1]).toMatchObject({ trigger: 'retry', status: 'completed' }));
    expect(checks.rows[0]!.dismissedAt).not.toBeNull();
    expect(await service.retry(1)).toBeNull();
    expect(await service.retry(2)).toBeNull();
  });
});
