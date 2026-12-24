import { describe, expect, it, vi } from 'vitest';

import { BookReadingSessionController } from './book-reading-session.controller';

describe('BookReadingSessionController', () => {
  it('delegates listSessions to service.listByBook', async () => {
    const mockResult = { items: [], total: 0, page: 1, pageSize: 25, stats: {} };
    const service = { listByBook: vi.fn().mockResolvedValue(mockResult) };
    const controller = new BookReadingSessionController(service as never, {} as never);
    const user = { id: 7 } as never;
    const query = { page: 1, pageSize: 25, sortBy: 'startedAt' as const, sortDir: 'desc' as const };

    const result = await controller.listSessions(10, query, user);

    expect(service.listByBook).toHaveBeenCalledWith(10, user, query);
    expect(result).toBe(mockResult);
  });

  it('delegates createSession to service.createManualSession', async () => {
    const created = { id: 1, source: 'manual' };
    const service = { createManualSession: vi.fn().mockResolvedValue(created) };
    const controller = new BookReadingSessionController(service as never, {} as never);
    const user = { id: 7 } as never;
    const dto = { startedAt: '2026-04-15T10:00:00.000Z', durationMinutes: 30 };

    const result = await controller.createSession(10, dto, user);

    expect(service.createManualSession).toHaveBeenCalledWith(10, dto, user);
    expect(result).toBe(created);
  });

  it('delegates deleteSession to service.deleteSessionByBook', async () => {
    const service = { deleteSessionByBook: vi.fn().mockResolvedValue(undefined) };
    const controller = new BookReadingSessionController(service as never, {} as never);
    const user = { id: 7 } as never;

    await controller.deleteSession(10, 5, user);

    expect(service.deleteSessionByBook).toHaveBeenCalledWith(10, 5, user);
  });

  it('listSessions handles different query params', async () => {
    const mockResult = { items: [], total: 5, page: 2, pageSize: 10, stats: {} };
    const service = { listByBook: vi.fn().mockResolvedValue(mockResult) };
    const controller = new BookReadingSessionController(service as never, {} as never);
    const user = { id: 7 } as never;
    const query = { page: 2, pageSize: 10, sortBy: 'durationSeconds' as const, sortDir: 'asc' as const, dateFrom: '2026-01-01' };

    const result = await controller.listSessions(10, query, user);

    expect(service.listByBook).toHaveBeenCalledWith(10, user, query);
    expect(result).toBe(mockResult);
  });

  it('deleteSession propagates errors from service', async () => {
    const { NotFoundException } = await import('@nestjs/common');
    const service = { deleteSessionByBook: vi.fn().mockRejectedValue(new NotFoundException('Reading session not found')) };
    const controller = new BookReadingSessionController(service as never, {} as never);
    const user = { id: 7 } as never;

    await expect(controller.deleteSession(10, 99, user)).rejects.toThrow(NotFoundException);
  });

  it('delegates continueFromSession to the position service', async () => {
    const moved = { fileId: 3, format: 'epub', percentage: 63.46, moved: ['text'], left: [] };
    const positions = { continueFrom: vi.fn().mockResolvedValue(moved) };
    const controller = new BookReadingSessionController({} as never, positions as never);
    const user = { id: 7 } as never;

    await expect(controller.continueFromSession(10, 5, user)).resolves.toBe(moved);
    expect(positions.continueFrom).toHaveBeenCalledWith(10, 5, user);
  });

  it('delegates the deletion preview and the restore to the position service', async () => {
    const positions = { previewDeletion: vi.fn().mockResolvedValue('preview'), deleteAndRestore: vi.fn().mockResolvedValue('restored') };
    const controller = new BookReadingSessionController({} as never, positions as never);
    const user = { id: 7 } as never;

    await expect(controller.previewDeletion(10, 5, user)).resolves.toBe('preview');
    await expect(controller.deleteAndRestore(10, 5, user)).resolves.toBe('restored');
    expect(positions.previewDeletion).toHaveBeenCalledWith(10, 5, user);
    expect(positions.deleteAndRestore).toHaveBeenCalledWith(10, 5, user);
  });
});
