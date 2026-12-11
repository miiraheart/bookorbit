import { Module } from '@nestjs/common';

import { AiModule } from '../ai/ai.module';
import { AnnotationModule } from '../annotation/annotation.module';
import { BookModule } from '../book/book.module';
import { PushModule } from '../push/push.module';
import { EpubModule } from '../reader/epub/epub.module';
import { Lemmatizer } from './lexique/lemmatizer';
import { ReversoClient } from './reverso/reverso.client';
import { WordsAiService } from './words-ai.service';
import { WordsAudioService } from './words-audio.service';
import { WordsCacheRepository } from './words-cache.repository';
import { WordsExportService } from './words-export.service';
import { WordsHealthService } from './words-health.service';
import { WordsLookupService } from './words-lookup.service';
import { WordsController } from './words.controller';
import { WordsRepository } from './words.repository';
import { WordsService } from './words.service';

@Module({
  imports: [AiModule, AnnotationModule, BookModule, EpubModule, PushModule],
  controllers: [WordsController],
  providers: [
    { provide: ReversoClient, useFactory: () => new ReversoClient() },
    { provide: Lemmatizer, useFactory: () => new Lemmatizer() },
    WordsRepository,
    WordsCacheRepository,
    WordsLookupService,
    WordsService,
    WordsAiService,
    WordsAudioService,
    WordsExportService,
    WordsHealthService,
  ],
})
export class WordsModule {}
