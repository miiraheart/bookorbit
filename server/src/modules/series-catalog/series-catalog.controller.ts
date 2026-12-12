import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { Permission } from '@bookorbit/types';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import {
  AddSeriesVolumeDto,
  LinkVolumeBookDto,
  MarkVolumesReadDto,
  MatchQueueQueryDto,
  ReadBackfillDto,
  ReadingOrderDto,
  SeriesSettingsDto,
  TimelineQueryDto,
  UpdateReadingOrderDto,
  UpdateSeriesCatalogDto,
  UpdateSeriesVolumeDto,
} from './dto/series-catalog.dto';
import { ReadBackfillService } from './read-backfill.service';
import { SeriesActionsService } from './series-actions.service';
import { SeriesCatalogService } from './series-catalog.service';
import { SeriesViewService } from './series-view.service';

/** A series as a catalogue: its timeline, the reader's marks and orders, and the fixes to it. */
@Controller('series-catalog')
export class SeriesCatalogController {
  constructor(
    private readonly view: SeriesViewService,
    private readonly actions: SeriesActionsService,
    private readonly catalog: SeriesCatalogService,
    private readonly backfill: ReadBackfillService,
  ) {}

  @Get('mine')
  mySeries(@CurrentUser() user: RequestUser) {
    return this.view.mySeries(user);
  }

  @Get('settings')
  settings(@CurrentUser() user: RequestUser) {
    return this.actions.settings(user.id);
  }

  @Put('settings')
  saveSettings(@Body() dto: SeriesSettingsDto, @CurrentUser() user: RequestUser) {
    return this.actions.saveSettings(user.id, {
      stalledDays: dto.stalledDays,
      digestEnabled: dto.digestEnabled,
      digestDay: dto.digestDay,
      digestHour: dto.digestHour,
      ...(dto.readSync !== undefined ? { readSync: dto.readSync } : {}),
    });
  }

  @Get('books/:bookId/strip')
  async strip(@Param('bookId', ParseIntPipe) bookId: number, @CurrentUser() user: RequestUser) {
    return { strip: await this.view.strip(bookId, user) };
  }

  @Get('matches')
  @RequirePermission(Permission.ManageMetadataConfig)
  matches(@Query() query: MatchQueueQueryDto) {
    return this.actions.matches(query.seriesId);
  }

  @Post('matches/:matchId/accept')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission(Permission.ManageMetadataConfig)
  accept(@Param('matchId', ParseIntPipe) matchId: number) {
    return this.actions.resolveMatch(matchId, true);
  }

  @Post('matches/:matchId/reject')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission(Permission.ManageMetadataConfig)
  reject(@Param('matchId', ParseIntPipe) matchId: number) {
    return this.actions.resolveMatch(matchId, false);
  }

  /** The reader's own Goodreads read shelves onto her library books. Run with `dryRun` first. */
  @Get('read-sync')
  readSync(@CurrentUser() user: RequestUser) {
    return this.backfill.state(user.id);
  }

  @Post('read-backfill')
  readBackfill(@Body() dto: ReadBackfillDto, @CurrentUser() user: RequestUser) {
    return this.backfill.run(user.id, dto.dryRun, dto.confirmed === true);
  }

  @Patch('volumes/:volumeId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission(Permission.ManageMetadataConfig)
  updateVolume(@Param('volumeId', ParseIntPipe) volumeId: number, @Body() dto: UpdateSeriesVolumeDto) {
    return this.actions.updateVolume(volumeId, dto);
  }

  @Post('volumes/:volumeId/books')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission(Permission.ManageMetadataConfig)
  linkBook(@Param('volumeId', ParseIntPipe) volumeId: number, @Body() dto: LinkVolumeBookDto, @CurrentUser() user: RequestUser) {
    return this.actions.linkBook(volumeId, dto.bookId, user);
  }

  @Delete('volumes/:volumeId/books/:bookId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission(Permission.ManageMetadataConfig)
  unlinkBook(@Param('volumeId', ParseIntPipe) volumeId: number, @Param('bookId', ParseIntPipe) bookId: number) {
    return this.actions.unlinkBook(volumeId, bookId);
  }

  @Get(':seriesId/timeline')
  timeline(@Param('seriesId', ParseIntPipe) seriesId: number, @Query() query: TimelineQueryDto, @CurrentUser() user: RequestUser) {
    return this.view.timeline(seriesId, user, query.order);
  }

  @Post(':seriesId/refresh')
  @RequirePermission(Permission.ManageMetadataConfig)
  refresh(@Param('seriesId', ParseIntPipe) seriesId: number) {
    return this.catalog.refresh(seriesId);
  }

  @Patch(':seriesId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission(Permission.ManageMetadataConfig)
  updateCatalog(@Param('seriesId', ParseIntPipe) seriesId: number, @Body() dto: UpdateSeriesCatalogDto) {
    return this.actions.updateCatalog(seriesId, dto);
  }

  @Post(':seriesId/volumes')
  @RequirePermission(Permission.ManageMetadataConfig)
  async addVolume(@Param('seriesId', ParseIntPipe) seriesId: number, @Body() dto: AddSeriesVolumeDto) {
    return { id: await this.actions.addVolume(seriesId, dto) };
  }

  @Post(':seriesId/read')
  @HttpCode(HttpStatus.NO_CONTENT)
  markRead(@Param('seriesId', ParseIntPipe) seriesId: number, @Body() dto: MarkVolumesReadDto, @CurrentUser() user: RequestUser) {
    return this.actions.markRead(seriesId, dto.volumeIds, dto.read, user);
  }

  @Post(':seriesId/orders')
  async createOrder(@Param('seriesId', ParseIntPipe) seriesId: number, @Body() dto: ReadingOrderDto, @CurrentUser() user: RequestUser) {
    return { id: await this.actions.createOrder(seriesId, dto, user) };
  }

  @Patch(':seriesId/orders/:orderId')
  @HttpCode(HttpStatus.NO_CONTENT)
  updateOrder(
    @Param('seriesId', ParseIntPipe) seriesId: number,
    @Param('orderId', ParseIntPipe) orderId: number,
    @Body() dto: UpdateReadingOrderDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.actions.updateOrder(seriesId, orderId, dto, user);
  }

  @Delete(':seriesId/orders/:orderId')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeOrder(@Param('seriesId', ParseIntPipe) seriesId: number, @Param('orderId', ParseIntPipe) orderId: number, @CurrentUser() user: RequestUser) {
    return this.actions.removeOrder(seriesId, orderId, user);
  }
}
