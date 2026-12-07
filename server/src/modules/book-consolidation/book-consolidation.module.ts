import { Module } from '@nestjs/common';

import { ReadingAttemptEventsModule } from '../user-book-status/reading-attempt-events.module';
import { BookConsolidationRepository } from './book-consolidation.repository';
import { BookConsolidationService } from './book-consolidation.service';

/** Imports no feature module, so file-write, book-move, the scanner and book-merge can all use it. */
@Module({
  imports: [ReadingAttemptEventsModule],
  providers: [BookConsolidationRepository, BookConsolidationService],
  exports: [BookConsolidationService],
})
export class BookConsolidationModule {}
