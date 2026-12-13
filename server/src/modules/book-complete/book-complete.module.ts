import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { BookModule } from '../book/book.module';
import { BookLinkModule } from '../book-link/book-link.module';
import { BookRequestModule } from '../book-request/book-request.module';
import { ReadAloudPairsDataModule } from '../read-aloud-pairs/read-aloud-pairs-data.module';
import { ReadAloudPairsModule } from '../read-aloud-pairs/read-aloud-pairs.module';
import { UserPreferencesModule } from '../user-preferences/user-preferences.module';
import { BookCompletionController, BookRequestBatchController } from './book-complete.controller';
import { BookCompletionRepository } from './book-completion.repository';
import { BookCompletionService } from './book-completion.service';
import { BookRequestBulkRepository } from './book-request-bulk.repository';
import { BookRequestBulkService } from './book-request-bulk.service';

/** Bulk requests and "complete" books. Sits above the request and read-along modules, so neither imports the other. */
@Module({
  imports: [AuthModule, BookModule, BookLinkModule, BookRequestModule, ReadAloudPairsModule, ReadAloudPairsDataModule, UserPreferencesModule],
  controllers: [BookRequestBatchController, BookCompletionController],
  providers: [BookRequestBulkRepository, BookRequestBulkService, BookCompletionRepository, BookCompletionService],
})
export class BookCompleteModule {}
