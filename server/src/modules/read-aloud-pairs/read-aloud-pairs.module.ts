import { Module } from '@nestjs/common';

import { BookModule } from '../book/book.module';
import { LibraryModule } from '../library/library.module';
import { ReadAloudModule } from '../read-aloud/read-aloud.module';
import { UserPreferencesModule } from '../user-preferences/user-preferences.module';
import { ReadAlongMatchIndex } from './read-aloud-match-index';
import { ReadAloudMatchIndexRepository } from './read-aloud-match-index.repository';
import { ReadAloudPairListService } from './read-aloud-pair-list.service';
import { ReadAloudPairController } from './read-aloud-pair.controller';
import { ReadAloudPairService } from './read-aloud-pair.service';
import { ReadAloudPairsDataModule } from './read-aloud-pairs-data.module';
import { ReadAlongBookStatesRepository } from './read-along-book-states.repository';
import { ReadAlongBookStatesService } from './read-along-book-states.service';
import { ReadAlongPairBuildService } from './read-along-pair-build.service';
import { ReadAlongRelinkService } from './read-along-relink.service';

@Module({
  imports: [ReadAloudPairsDataModule, BookModule, LibraryModule, ReadAloudModule, UserPreferencesModule],
  controllers: [ReadAloudPairController],
  providers: [
    ReadAloudMatchIndexRepository,
    ReadAlongMatchIndex,
    ReadAloudPairService,
    ReadAloudPairListService,
    ReadAlongBookStatesRepository,
    ReadAlongBookStatesService,
    ReadAlongPairBuildService,
    ReadAlongRelinkService,
  ],
  exports: [ReadAloudPairService, ReadAlongPairBuildService],
})
export class ReadAloudPairsModule {}
