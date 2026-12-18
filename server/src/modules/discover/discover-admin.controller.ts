import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Put } from '@nestjs/common';
import { Permission } from '@bookorbit/types';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { DiscoverSourcesDto } from './dto/discover-tab-query.dto';
import { DiscoverRefreshService } from './discover-refresh.service';
import { DiscoverSourcesService } from './discover-sources.service';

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
  start(@CurrentUser() user: RequestUser) {
    return this.refresh.start(true, user.id);
  }
}

/** Discover's sources: which are on, and in what order they are read and shown. */
@Controller('admin/discover/sources')
@RequirePermission(Permission.ManageMetadataConfig)
export class DiscoverSourcesController {
  constructor(private readonly sources: DiscoverSourcesService) {}

  @Get()
  status() {
    return this.sources.status();
  }

  @Put()
  save(@Body() body: DiscoverSourcesDto) {
    return this.sources.save(body);
  }

  /** One request to the source's own page through its configured path (proxy or direct), and what came back. */
  @Post(':key/test')
  @HttpCode(HttpStatus.OK)
  test(@Param('key') key: string) {
    return this.sources.test(key);
  }

  /** One source's feeds now, without a whole pass; answers at once with the run's status. */
  @Post(':key/refresh')
  @HttpCode(HttpStatus.ACCEPTED)
  refresh(@Param('key') key: string, @CurrentUser() user: RequestUser) {
    return this.sources.refreshSource(key, user.id);
  }
}
