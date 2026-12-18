import { Module } from '@nestjs/common';

import { BookModule } from '../book/book.module';
import { GoodreadsController } from './goodreads.controller';
import { GoodreadsItemsRepository } from './goodreads-items.repository';
import { GoodreadsRepository } from './goodreads.repository';
import { GoodreadsShelvesService } from './goodreads-shelves.service';
import { GoodreadsService } from './goodreads.service';

@Module({
  imports: [BookModule],
  controllers: [GoodreadsController],
  providers: [GoodreadsRepository, GoodreadsItemsRepository, GoodreadsService, GoodreadsShelvesService],
  exports: [GoodreadsShelvesService],
})
export class GoodreadsModule {}
