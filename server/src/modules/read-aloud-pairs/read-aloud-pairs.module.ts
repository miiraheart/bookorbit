import { Module } from '@nestjs/common';

import { BookModule } from '../book/book.module';
import { JobsModule } from '../jobs/jobs.module';
import { LibraryModule } from '../library/library.module';
import { ReadAloudModule } from '../read-aloud/read-aloud.module';
import { UserPreferencesModule } from '../user-preferences/user-preferences.module';
import { ReadAlongMatchIndex } from './read-aloud-match-index';
import { ReadAloudMatchIndexRepository } from './read-aloud-match-index.repository';
import { ReadAloudPairListService } from './read-aloud-pair-list.service';
import { ReadAloudPairController } from './read-aloud-pair.controller';
import { ReadAloudPairService } from './read-aloud-pair.service';
import { ReadAloudPairsDataModule } from './read-aloud-pairs-data.module';
import { ReadAlongAutoBuildJobSource } from './read-along-auto-build-job-source';
import { ReadAlongAutoBuildsRepository } from './read-along-auto-builds.repository';
import { ReadAlongBookStatesRepository } from './read-along-book-states.repository';
import { ReadAlongBookStatesService } from './read-along-book-states.service';
import { ReadAlongPairBuildService } from './read-along-pair-build.service';
import { ReadAlongStateRefreshesRepository } from './read-along-state-refreshes.repository';
import { ReadAlongStatesJobSource } from './read-along-states-job-source';

@Module({
  imports: [ReadAloudPairsDataModule, BookModule, LibraryModule, ReadAloudModule, UserPreferencesModule, JobsModule],
  controllers: [ReadAloudPairController],
  providers: [
    ReadAloudMatchIndexRepository,
    ReadAlongMatchIndex,
    ReadAloudPairService,
    ReadAloudPairListService,
    ReadAlongBookStatesRepository,
    ReadAlongBookStatesService,
    ReadAlongPairBuildService,
    ReadAlongStateRefreshesRepository,
    ReadAlongStatesJobSource,
    ReadAlongAutoBuildsRepository,
    ReadAlongAutoBuildJobSource,
  ],
  exports: [ReadAloudPairService, ReadAlongPairBuildService],
})
export class ReadAloudPairsModule {}
