import { Module } from '@nestjs/common';

import { ReadAloudPairsRepository } from './read-aloud-pairs.repository';
import { ReadAlongPairsStorage } from './read-along-pairs.storage';

/** Pair storage only, with no module imports, so the read-aloud and book modules can use it without a cycle. */
@Module({
  providers: [ReadAlongPairsStorage, ReadAloudPairsRepository],
  exports: [ReadAlongPairsStorage, ReadAloudPairsRepository],
})
export class ReadAloudPairsDataModule {}
