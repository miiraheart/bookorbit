import { HttpStatus, Logger } from '@nestjs/common';

import { WorkHeldException } from './work-held.exception';
import { WorkHoldService } from './work-hold.service';

const HOLD = '00000000-0000-4000-8000-0000000000a1';
const OTHER = '00000000-0000-4000-8000-0000000000b2';
const UNTIL = new Date('2026-12-18T10:30:00.000Z');

function activeHold(change: Partial<{ id: string; expiresAt: Date; acknowledgedAt: Date | null }> = {}) {
  return { id: HOLD, expiresAt: UNTIL, acknowledgedAt: null, ...change };
}

function makeService() {
  const holds = {
    expireStale: vi.fn((): Promise<string[]> => Promise.resolve([])),
    findActive: vi.fn((): Promise<ReturnType<typeof activeHold> | null> => Promise.resolve(null)),
    acknowledge: vi.fn(() => Promise.resolve()),
    lift: vi.fn(() => Promise.resolve(true)),
  };
  const changes = { notify: vi.fn() };
  const service = new WorkHoldService(holds as never, changes as never);
  const freed = vi.fn();
  service.onFree(freed);
  return { service, holds, changes, freed };
}

const CHANGE = { type: 'work-hold', ownerId: null, state: true };

describe('WorkHoldService', () => {
  it('holds work until its first read succeeds, so a new container never starts work during a deploy', () => {
    const { service } = makeService();
    expect(service.held).toBe(true);
    expect(() => service.refuseWhileHeld()).toThrow(WorkHeldException);
  });

  it('frees work on the first read that finds no hold, and says so once', async () => {
    const { service, changes, freed } = makeService();
    await service.onApplicationBootstrap();
    expect(service.held).toBe(false);
    expect(() => service.refuseWhileHeld()).not.toThrow();
    expect(freed).toHaveBeenCalledTimes(1);
    expect(changes.notify).not.toHaveBeenCalled();

    await service.refresh();
    expect(freed).toHaveBeenCalledTimes(1);
  });

  it('sees a hold the deploy inserted, acknowledges it once, and tells the Jobs page', async () => {
    const { service, holds, changes } = makeService();
    await service.refresh();
    holds.findActive.mockResolvedValue(activeHold());
    await service.refresh();

    expect(service.held).toBe(true);
    expect(holds.acknowledge).toHaveBeenCalledWith(HOLD);
    expect(changes.notify).toHaveBeenCalledWith(CHANGE);

    holds.findActive.mockResolvedValue(activeHold({ acknowledgedAt: new Date() }));
    await service.refresh();
    expect(holds.acknowledge).toHaveBeenCalledTimes(1);
    expect(changes.notify).toHaveBeenCalledTimes(1);
  });

  it('refuses a person with 409 WORK_HELD and the time the hold runs out', async () => {
    const { service, holds } = makeService();
    holds.findActive.mockResolvedValue(activeHold());
    await service.refresh();

    let caught: unknown;
    try {
      service.refuseWhileHeld();
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(WorkHeldException);
    const refusal = caught as WorkHeldException;
    expect(refusal.getStatus()).toBe(HttpStatus.CONFLICT);
    expect(refusal.getResponse()).toMatchObject({ errorCode: 'WORK_HELD', errorMeta: { until: UNTIL.toISOString() } });
  });

  it('notices a release written by the deploy, notifies, and frees work', async () => {
    const { service, holds, changes, freed } = makeService();
    holds.findActive.mockResolvedValue(activeHold());
    await service.refresh();
    freed.mockClear();
    changes.notify.mockClear();

    holds.findActive.mockResolvedValue(null);
    await service.refresh();

    expect(service.held).toBe(false);
    expect(changes.notify).toHaveBeenCalledWith(CHANGE);
    expect(freed).toHaveBeenCalledTimes(1);
  });

  it('notices a hold replaced by another one', async () => {
    const { service, holds, changes, freed } = makeService();
    holds.findActive.mockResolvedValue(activeHold());
    await service.refresh();
    changes.notify.mockClear();

    holds.findActive.mockResolvedValue(activeHold({ id: OTHER }));
    await service.refresh();

    expect(service.held).toBe(true);
    expect(changes.notify).toHaveBeenCalledWith(CHANGE);
    expect(freed).not.toHaveBeenCalled();
  });

  it('expires a stale hold before reading the active one, then frees work', async () => {
    const { service, holds, changes, freed } = makeService();
    holds.findActive.mockResolvedValue(activeHold());
    await service.refresh();
    changes.notify.mockClear();

    holds.expireStale.mockResolvedValue([HOLD]);
    holds.findActive.mockResolvedValue(null);
    await service.refresh();

    expect(holds.expireStale.mock.invocationCallOrder.at(-1)!).toBeLessThan(holds.findActive.mock.invocationCallOrder.at(-1)!);
    expect(service.held).toBe(false);
    expect(changes.notify).toHaveBeenCalledWith(CHANGE);
    expect(freed).toHaveBeenCalledTimes(1);
  });

  it('tells the Jobs page about a row it expired even when no hold was in memory', async () => {
    const { service, holds, changes } = makeService();
    await service.refresh();
    holds.expireStale.mockResolvedValue([HOLD]);
    await service.refresh();
    expect(changes.notify).toHaveBeenCalledWith(CHANGE);
  });

  it('keeps its last answer when a read fails, and logs the failure once', async () => {
    const { service, holds, changes, freed } = makeService();
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      holds.findActive.mockResolvedValue(activeHold());
      await service.refresh();
      changes.notify.mockClear();

      holds.findActive.mockRejectedValue(new Error('connection refused'));
      await service.refresh();
      await service.refresh();
      expect(service.held).toBe(true);
      expect(freed).not.toHaveBeenCalled();
      expect(changes.notify).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^\[work_hold\.watch\] \[fail\] .*error="connection refused"/));

      holds.findActive.mockResolvedValue(null);
      await service.refresh();
      expect(service.held).toBe(false);

      holds.expireStale.mockRejectedValue(new Error('timeout'));
      await service.refresh();
      expect(service.held).toBe(false);
    } finally {
      warn.mockRestore();
    }
  });

  it('stays held through a failed first read', async () => {
    const { service, holds, freed } = makeService();
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      holds.findActive.mockRejectedValue(new Error('starting up'));
      await service.onApplicationBootstrap();
      expect(service.held).toBe(true);
      expect(freed).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('lifts an active hold for an admin and frees work at once', async () => {
    const { service, holds, changes, freed } = makeService();
    holds.findActive.mockResolvedValue(activeHold());
    await service.refresh();
    changes.notify.mockClear();
    holds.lift.mockImplementation(() => {
      holds.findActive.mockResolvedValue(null);
      return Promise.resolve(true);
    });

    await expect(service.lift(HOLD, 4)).resolves.toBe(true);

    expect(holds.lift).toHaveBeenCalledWith(HOLD, 4);
    expect(service.held).toBe(false);
    expect(changes.notify).toHaveBeenCalledWith(CHANGE);
    expect(freed).toHaveBeenCalledTimes(1);
  });

  it('reports a lift that found the hold already ended', async () => {
    const { service, holds } = makeService();
    holds.lift.mockResolvedValue(false);
    await expect(service.lift(HOLD, 4)).resolves.toBe(false);
  });

  it('lets a listener stop listening, and survives one that throws', async () => {
    const { service, holds } = makeService();
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const stop = service.onFree(() => {
        throw new Error('listener broke');
      });
      const later = vi.fn();
      const stopLater = service.onFree(later);
      stopLater();
      await service.refresh();
      expect(service.held).toBe(false);
      expect(later).not.toHaveBeenCalled();
      stop();
      holds.findActive.mockResolvedValue(activeHold());
      await service.refresh();
      expect(service.held).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });
});
