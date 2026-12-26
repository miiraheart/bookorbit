import { Module } from '@nestjs/common';

import { UserModule } from '../user/user.module';
import { ReadingAttemptEventsModule } from '../user-book-status/reading-attempt-events.module';
import { BookConsolidationRepository } from './book-consolidation.repository';
import { BookConsolidationService } from './book-consolidation.service';

/** Imports no feature module but the accounts, so file-write, book-move, the scanner and book-merge can all use it. */
@Module({
  imports: [ReadingAttemptEventsModule, UserModule],
  providers: [BookConsolidationRepository, BookConsolidationService],
  exports: [BookConsolidationService],
})
export class BookConsolidationModule {}
