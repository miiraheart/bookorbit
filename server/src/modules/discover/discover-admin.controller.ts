import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Put } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { Permission } from '@bookorbit/types';

import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { DiscoverSourcesDto } from './dto/discover-tab-query.dto';
import { DiscoverLevelsService } from './discover-levels.service';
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
  start() {
    return this.refresh.start(true);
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
  refresh(@Param('key') key: string) {
    return this.sources.refreshSource(key);
  }
}

/** Measured French reading levels, pushed from the measuring script's file (up to 8 MB of JSON). */
@Controller('admin/discover/levels')
@RequirePermission(Permission.ManageMetadataConfig)
export class DiscoverLevelsController {
  constructor(private readonly levels: DiscoverLevelsService) {}

  @Post()
  @RouteConfig({ bodyLimit: 8 * 1024 * 1024 })
  import(@Body() body: unknown) {
    return this.levels.import(body);
  }
}
