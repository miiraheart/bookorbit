import { Module } from '@nestjs/common';

import { BookModule } from '../book/book.module';
import { ScannerModule } from '../scanner/scanner.module';
import { ReadingAttemptEventsModule } from '../user-book-status/reading-attempt-events.module';
import { WorkMatchModule } from '../work-match/work-match.module';
import { BookLinkController } from './book-link.controller';
import { BookLinkRepository } from './book-link.repository';
import { BookLinkService } from './book-link.service';
import { ScannedBookLinker } from './scanned-book-linker.service';

@Module({
  imports: [BookModule, ScannerModule, ReadingAttemptEventsModule, WorkMatchModule],
  controllers: [BookLinkController],
  providers: [BookLinkService, BookLinkRepository, ScannedBookLinker],
  exports: [BookLinkService],
})
export class BookLinkModule {}
