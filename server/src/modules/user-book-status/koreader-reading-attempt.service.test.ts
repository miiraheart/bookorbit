import { AchievementEventsService } from '../achievement/achievement-events.service';
import { NextUpListener } from '../collection/next-up.listener';
import { KoreaderReadingAttemptService } from './koreader-reading-attempt.service';
import { ReadingAttemptEventsService } from './reading-attempt-events.service';

describe('KoreaderReadingAttemptService', () => {
  it('announces a reread that KOReader stats finish as read, which takes the book out of Next Up', async () => {
    const tx = {};
    const reread = { id: 2, userId: 1, bookId: 10, startedOn: '2026-03-01', endedOn: null, outcome: null, origin: 'koreader' };
    const repo = {
      bookTransaction: vi.fn((_userId: number, _bookId: number, callback: (tx: object) => Promise<unknown>) => callback(tx)),
      findActive: vi.fn().mockResolvedValue(reread),
      findLatest: vi.fn().mockResolvedValue({ id: 1, outcome: 'completed', startedOn: '2025-01-01', endedOn: '2025-01-10' }),
      findStatus: vi.fn().mockResolvedValue({ status: 'rereading', source: 'auto' }),
      finishThreshold: vi.fn().mockResolvedValue(98),
      update: vi.fn((_tx: object, _userId: number, _bookId: number, _id: number, patch: object) => Promise.resolve({ ...reread, ...patch })),
      project: vi.fn().mockResolvedValue(undefined),
      linkDatedStats: vi.fn().mockResolvedValue(false),
    };
    const achievements = new AchievementEventsService();
    const attemptEvents = new ReadingAttemptEventsService();
    const nextUp = { removeFinished: vi.fn().mockResolvedValue(undefined) };
    new NextUpListener(achievements, attemptEvents, nextUp as never).onModuleInit();
    const service = new KoreaderReadingAttemptService(repo as never, attemptEvents, achievements);
    const session = {
      sessionId: 's1',
      startedAt: new Date('2026-03-05T18:00:00Z'),
      endedAt: new Date('2026-03-05T19:00:00Z'),
      startsAtOpeningPage: false,
      durationSeconds: 3600,
      progressDelta: 20,
      endProgress: 100,
    };

    await service.recordUpload({ userId: 1, bookId: 10, libraryId: 3, bookFileId: 5, deviceId: 'kr', timeZone: 'UTC' }, () =>
      Promise.resolve({ insertedSessions: [session], updatedSessions: [] }),
    );

    expect(repo.project).toHaveBeenCalledWith(tx, 1, 10, expect.objectContaining({ status: 'read' }));
    expect(nextUp.removeFinished).toHaveBeenCalledExactlyOnceWith(1, [10]);
  });
});
