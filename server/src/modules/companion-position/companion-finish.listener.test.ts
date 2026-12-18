import { describe, expect, it, vi } from 'vitest';

import { ACHIEVEMENT_EVENT_BOOK_STATUS_CHANGED, AchievementEventsService } from '../achievement/achievement-events.service';
import { CompanionFinishListener } from './companion-finish.listener';
import type { CompanionPositionRepository } from './companion-position.repository';

function setup(source: 'manual' | 'auto' | null) {
  const events = new AchievementEventsService();
  const repository = { statusSource: vi.fn().mockResolvedValue(source), clearOverride: vi.fn().mockResolvedValue(undefined) };
  const listener = new CompanionFinishListener(events, repository as unknown as CompanionPositionRepository);
  listener.onModuleInit();
  const change = async (previousStatus: string | null, newStatus: string) => {
    events.emit(ACHIEVEMENT_EVENT_BOOK_STATUS_CHANGED, { userId: 1, bookId: 7, previousStatus, newStatus });
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { repository, change };
}

describe('CompanionFinishListener', () => {
  it('clears where she said she is when she marks the book finished herself', async () => {
    for (const [previous, next] of [
      ['reading', 'read'],
      [null, 'read'],
      ['want_to_read', 'skimmed'],
    ] as const) {
      const { repository, change } = setup('manual');
      await change(previous, next);
      expect(repository.clearOverride).toHaveBeenCalledWith(1, 7);
    }
  });

  it('keeps it for a finish her reader marked', async () => {
    const { repository, change } = setup('auto');
    await change('reading', 'read');
    expect(repository.clearOverride).not.toHaveBeenCalled();
  });

  it('keeps it when the book was already finished or is not finished now', async () => {
    const { repository, change } = setup('manual');
    await change('read', 'rereading');
    await change('reading', 'on_hold');
    expect(repository.statusSource).not.toHaveBeenCalled();
    expect(repository.clearOverride).not.toHaveBeenCalled();
  });

  it('keeps it when the status cannot be read', async () => {
    const { repository, change } = setup('manual');
    repository.statusSource.mockRejectedValue(new Error('db down'));
    await change('reading', 'read');
    expect(repository.clearOverride).not.toHaveBeenCalled();
  });
});
