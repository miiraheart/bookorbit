import { Module } from '@nestjs/common';

import { STORY_PRINT_READER, type StoryPrintReader } from '../copies/story-guide-copies.service';
import { STORY_TEXT_READER, type StoryTextReader } from '../story-text.service';
import { BookTextService } from './book-text.service';

/**
 * Book text for the story guides and for other modules, kept beside the files upstream owns so that
 * nothing moves. The story guides read their text and prints through it, so every text worker shares
 * one cap; it is the one way in for anybody else.
 */
@Module({
  providers: [
    BookTextService,
    {
      provide: STORY_TEXT_READER,
      useFactory:
        (texts: BookTextService): StoryTextReader =>
        (path) =>
          texts.read(path, { sketch: true, priority: 'interactive' }),
      inject: [BookTextService],
    },
    {
      provide: STORY_PRINT_READER,
      useFactory:
        (texts: BookTextService): StoryPrintReader =>
        (path, request) =>
          texts.readPrint(path, request),
      inject: [BookTextService],
    },
  ],
  exports: [BookTextService, STORY_TEXT_READER, STORY_PRINT_READER],
})
export class StoryTextModule {}
