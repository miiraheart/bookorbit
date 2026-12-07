import { ACHIEVEMENT_EVENT_BOOK_STATUS_CHANGED, AchievementEventsService } from '../achievement/achievement-events.service';
import { NextUpListener } from './next-up.listener';

describe('NextUpListener', () => {
  function setup() {
    const events = new AchievementEventsService();
    const nextUp = { removeFinished: vi.fn().mockResolvedValue(undefined) };
    new NextUpListener(events, nextUp as never).onModuleInit();
    return { events, nextUp };
  }

  it('takes a book out of Next Up when it is marked read', () => {
    const { events, nextUp } = setup();

    events.emit(ACHIEVEMENT_EVENT_BOOK_STATUS_CHANGED, { userId: 1, bookId: 5, newStatus: 'read', previousStatus: 'reading' });

    expect(nextUp.removeFinished).toHaveBeenCalledWith(1, 5);
  });

  it('leaves the queue alone for any other status', () => {
    const { events, nextUp } = setup();

    events.emit(ACHIEVEMENT_EVENT_BOOK_STATUS_CHANGED, { userId: 1, bookId: 5, newStatus: 'reading', previousStatus: null });
    events.emit(ACHIEVEMENT_EVENT_BOOK_STATUS_CHANGED, { userId: 1, bookId: 5, newStatus: 'abandoned', previousStatus: 'reading' });

    expect(nextUp.removeFinished).not.toHaveBeenCalled();
  });
});
