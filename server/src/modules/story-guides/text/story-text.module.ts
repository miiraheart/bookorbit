import { Module } from '@nestjs/common';

import { STORY_TEXT_READER, type StoryTextReader } from '../story-text.service';
import { BookTextService } from './book-text.service';

/**
 * Book text for the story guides and for other modules, kept beside the files upstream owns so that
 * nothing moves: the story guides read through it, and it is the one way in for anybody else.
 */
@Module({
  providers: [
    BookTextService,
    {
      provide: STORY_TEXT_READER,
      useFactory:
        (texts: BookTextService): StoryTextReader =>
        (path) =>
          texts.read(path, { sketch: true }),
      inject: [BookTextService],
    },
  ],
  exports: [BookTextService, STORY_TEXT_READER],
})
export class StoryTextModule {}
