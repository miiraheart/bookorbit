import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import {
  AddGoodreadsSourceDto,
  ConfirmGoodreadsReadSyncDto,
  ListGoodreadsItemsDto,
  RenameGoodreadsSourceDto,
  ReplaceGoodreadsSnapshotDto,
} from './dto';
import { GoodreadsReadSyncService } from './goodreads-read-sync.service';
import { GoodreadsService } from './goodreads.service';

/** Every route is the caller's own shelves: nothing here reads or writes another user's data. */
@Controller('goodreads')
export class GoodreadsController {
  constructor(
    private readonly service: GoodreadsService,
    private readonly readSync: GoodreadsReadSyncService,
  ) {}

  @Get()
  getOverview(@CurrentUser() user: RequestUser) {
    return this.service.getOverview(user.id);
  }

  @Get('items')
  listItems(@CurrentUser() user: RequestUser, @Query() query: ListGoodreadsItemsDto) {
    return this.service.listItems(user, query);
  }

  @Get('items/:source/:key')
  getItem(@CurrentUser() user: RequestUser, @Param('source') source: string, @Param('key') key: string) {
    return this.service.getItem(user, source, key);
  }

  /** A followed member's shelves can pass 1 MiB, the default body limit. */
  @Put('snapshot')
  @RouteConfig({ bodyLimit: 8 * 1024 * 1024 })
  replaceSnapshot(@CurrentUser() user: RequestUser, @Body() dto: ReplaceGoodreadsSnapshotDto) {
    return this.service.replaceSnapshot(user, dto);
  }

  @Post('sync')
  requestSync(@CurrentUser() user: RequestUser) {
    return this.service.requestSync(user.id);
  }

  @Post('sources')
  addSource(@CurrentUser() user: RequestUser, @Body() dto: AddGoodreadsSourceDto) {
    return this.service.addSource(user.id, dto);
  }

  @Patch('sources/:id')
  renameSource(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: RenameGoodreadsSourceDto) {
    return this.service.renameSource(user.id, id, dto.name);
  }

  /** Her read shelf against her copies: what a Confirm would mark, what it leaves alone, and what was marked. */
  @Get('read-sync')
  readSyncState(@CurrentUser() user: RequestUser) {
    return this.readSync.state(user.id);
  }

  @Post('read-sync/confirm')
  @HttpCode(HttpStatus.OK)
  confirmReadSync(@CurrentUser() user: RequestUser, @Body() dto: ConfirmGoodreadsReadSyncDto) {
    return this.readSync.confirm(user.id, dto.includeBookIds);
  }

  @Post('read-sync/off')
  @HttpCode(HttpStatus.OK)
  turnReadSyncOff(@CurrentUser() user: RequestUser) {
    return this.readSync.turnOff(user.id);
  }

  @Delete('sources/:id')
  removeSource(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.removeSource(user.id, id);
  }
}
