import { Controller, Get, Param, Query } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { DiscoverTabQueryDto } from './dto/discover-tab-query.dto';
import { DiscoverService } from './discover.service';

/** Open to every signed-in user: it reads stored feeds and the caller's own library, and writes nothing. */
@Controller('discover')
export class DiscoverController {
  constructor(private readonly discover: DiscoverService) {}

  @Get()
  overview(@CurrentUser() user: RequestUser) {
    return this.discover.overview(user);
  }

  @Get('tabs/:tab')
  tab(@CurrentUser() user: RequestUser, @Param('tab') tab: string, @Query() query: DiscoverTabQueryDto) {
    return this.discover.tab(user, tab, query.lang ?? 'all');
  }
}
