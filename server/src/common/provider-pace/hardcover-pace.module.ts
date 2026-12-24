import { Module } from '@nestjs/common';

import { HardcoverPace } from './hardcover-pace';

/** The one Hardcover pace for the server's own key: every module that calls Hardcover with it imports this. */
@Module({
  providers: [HardcoverPace],
  exports: [HardcoverPace],
})
export class HardcoverPaceModule {}
