import { Module } from '@nestjs/common';

import { DiscoverPace } from './discover-pace';
import { GoodreadsPaceRepository } from './goodreads-pace.repository';

/**
 * The one polite queue to Goodreads, shared by every caller in the server: Discover's passes and pages,
 * and the Goodreads shelves sync. Every Goodreads request goes through the pace and fetcher exported here.
 */
@Module({
  providers: [DiscoverPace, GoodreadsPaceRepository],
  exports: [DiscoverPace],
})
export class GoodreadsHttpModule {}
