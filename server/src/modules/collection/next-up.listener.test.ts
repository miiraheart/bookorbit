import { Test } from '@nestjs/testing';

import { ACHIEVEMENT_EVENT_BOOK_STATUS_CHANGED, AchievementEventsService } from '../achievement/achievement-events.service';
import { ReadingAttemptEventsModule } from '../user-book-status/reading-attempt-events.module';
import { ReadingAttemptEventsService } from '../user-book-status/reading-attempt-events.service';
import { NextUpListener } from './next-up.listener';
import { NextUpService } from './next-up.service';

describe('NextUpListener', () => {
  function setup() {
    const events = new AchievementEventsService();
    const readingAttemptEvents = new ReadingAttemptEventsService();
    const nextUp = { removeFinished: vi.fn().mockResolvedValue(undefined) };
    new NextUpListener(events, readingAttemptEvents, nextUp as never).onModuleInit();
    return { events, readingAttemptEvents, nextUp };
  }

  it('takes a book out of Next Up when it is marked read', () => {
    const { events, nextUp } = setup();

    events.emit(ACHIEVEMENT_EVENT_BOOK_STATUS_CHANGED, { userId: 1, bookId: 5, newStatus: 'read', previousStatus: 'reading' });

    expect(nextUp.removeFinished).toHaveBeenCalledWith(1, [5]);
  });

  it('leaves the queue alone for any other status', () => {
    const { events, nextUp } = setup();

    events.emit(ACHIEVEMENT_EVENT_BOOK_STATUS_CHANGED, { userId: 1, bookId: 5, newStatus: 'reading', previousStatus: null });
    events.emit(ACHIEVEMENT_EVENT_BOOK_STATUS_CHANGED, { userId: 1, bookId: 5, newStatus: 'abandoned', previousStatus: 'reading' });

    expect(nextUp.removeFinished).not.toHaveBeenCalled();
  });

  it('takes out the books a history edit or an import finished', () => {
    const { readingAttemptEvents, nextUp } = setup();

    readingAttemptEvents.notifyFinished(1, [5, 6]);

    expect(nextUp.removeFinished).toHaveBeenCalledExactlyOnceWith(1, [5, 6]);
  });

  it('gets the finished-books announcements through the module the collection module imports', async () => {
    const nextUp = { removeFinished: vi.fn().mockResolvedValue(undefined) };
    const moduleRef = await Test.createTestingModule({
      imports: [ReadingAttemptEventsModule],
      providers: [NextUpListener, AchievementEventsService, { provide: NextUpService, useValue: nextUp }],
    }).compile();
    await moduleRef.init();

    moduleRef.get(ReadingAttemptEventsService).notifyFinished(1, [5]);

    expect(nextUp.removeFinished).toHaveBeenCalledExactlyOnceWith(1, [5]);
    await moduleRef.close();
  });
});
