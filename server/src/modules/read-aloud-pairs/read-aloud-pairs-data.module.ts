import { Module } from '@nestjs/common';

import { ReadAloudPairsRepository } from './read-aloud-pairs.repository';
import { ReadAlongPairCheckService } from './read-along-pair-check.service';
import { ReadAlongPairsStorage } from './read-along-pairs.storage';
import { ReadAlongRelinkProposalsRepository } from './read-along-relink-proposals.repository';

/** Pair storage only, with no module imports, so the read-aloud and book modules can use it without a cycle. */
@Module({
  providers: [ReadAlongPairsStorage, ReadAlongRelinkProposalsRepository, ReadAloudPairsRepository, ReadAlongPairCheckService],
  exports: [ReadAlongPairsStorage, ReadAlongRelinkProposalsRepository, ReadAloudPairsRepository, ReadAlongPairCheckService],
})
export class ReadAloudPairsDataModule {}
