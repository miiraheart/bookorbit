import { Module } from '@nestjs/common';

import { AnnotationModule } from '../annotation/annotation.module';
import { BookModule } from '../book/book.module';
import { JobsModule } from '../jobs/jobs.module';
import { PushModule } from '../push/push.module';
import { ReversoClient } from './reverso/reverso.client';
import { WordsCacheRepository } from './words-cache.repository';
import { WordsHealthJobSource } from './words-health-job-source';
import { WordsHealthRepository } from './words-health.repository';
import { WordsHealthService } from './words-health.service';
import { WordsLookupService } from './words-lookup.service';
import { WordsController } from './words.controller';
import { WordsRepository } from './words.repository';
import { WordsService } from './words.service';

@Module({
  imports: [AnnotationModule, BookModule, JobsModule, PushModule],
  controllers: [WordsController],
  providers: [
    { provide: ReversoClient, useFactory: () => new ReversoClient() },
    WordsRepository,
    WordsCacheRepository,
    WordsLookupService,
    WordsService,
    WordsHealthRepository,
    WordsHealthService,
    WordsHealthJobSource,
  ],
})
export class WordsModule {}
