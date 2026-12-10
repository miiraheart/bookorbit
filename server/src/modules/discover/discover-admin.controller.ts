import { Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { Permission } from '@bookorbit/types';

import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { DiscoverRefreshService } from './discover-refresh.service';

/** The nightly refresh on demand, awards included. It answers at once; the run goes on in the background. */
@Controller('admin/discover/refresh')
@RequirePermission(Permission.ManageMetadataConfig)
export class DiscoverAdminController {
  constructor(private readonly refresh: DiscoverRefreshService) {}

  @Get()
  status() {
    return this.refresh.status();
  }

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  start() {
    return this.refresh.start(true);
  }
}
