import { ConflictException } from '@nestjs/common';
import { WORK_HELD_ERROR_CODE } from '@bookorbit/types';

/** A person asked for new work while a deploy holds it. Not queued: they expect an answer now. */
export class WorkHeldException extends ConflictException {
  constructor(until: Date | null) {
    super({
      message: 'The server is being updated, so nothing new can start right now. Try again in a few minutes.',
      errorCode: WORK_HELD_ERROR_CODE,
      ...(until ? { errorMeta: { until: until.toISOString() } } : {}),
    });
  }
}
