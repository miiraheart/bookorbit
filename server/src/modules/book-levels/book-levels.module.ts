import { Module } from '@nestjs/common';

import { JobsModule } from '../jobs/jobs.module';
import { BookLevelsJobSource } from './book-levels-job-source';
import { BookLevelsController } from './book-levels.controller';
import { BookLevelsRepository } from './book-levels.repository';
import { BookLevelsService } from './book-levels.service';

/** Reading levels the server measures itself, starting with the French word list they are measured with. */
@Module({
  imports: [JobsModule],
  controllers: [BookLevelsController],
  providers: [BookLevelsRepository, BookLevelsService, BookLevelsJobSource],
})
export class BookLevelsModule {}
