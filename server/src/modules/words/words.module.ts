import { Module } from '@nestjs/common';

import { AiModule } from '../ai/ai.module';
import { AnnotationModule } from '../annotation/annotation.module';
import { BookModule } from '../book/book.module';
import { JobsModule } from '../jobs/jobs.module';
import { NotificationModule } from '../notification/notification.module';
import { EpubModule } from '../reader/epub/epub.module';
import { ReversoClient } from './reverso/reverso.client';
import { WordsAiService } from './words-ai.service';
import { WordsAudioService } from './words-audio.service';
import { WordsCacheRepository } from './words-cache.repository';
import { WordsExportService } from './words-export.service';
import { WordsUpkeepJobSource } from './words-upkeep-job-source';
import { WordsUpkeepRepository } from './words-upkeep.repository';
import { WordsUpkeepService } from './words-upkeep.service';
import { WordsLookupService } from './words-lookup.service';
import { WordsController } from './words.controller';
import { WordsRepository } from './words.repository';
import { WordsService } from './words.service';

@Module({
  imports: [AiModule, AnnotationModule, BookModule, EpubModule, JobsModule, NotificationModule],
  controllers: [WordsController],
  providers: [
    { provide: ReversoClient, useFactory: () => new ReversoClient() },
    WordsRepository,
    WordsCacheRepository,
    WordsLookupService,
    WordsService,
    WordsAiService,
    WordsAudioService,
    WordsExportService,
    WordsUpkeepRepository,
    WordsUpkeepService,
    WordsUpkeepJobSource,
  ],
})
export class WordsModule {}
