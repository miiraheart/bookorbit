import { Body, Controller, Get, Param, ParseIntPipe, Patch, Query } from '@nestjs/common';

import { AuditAction, AuditResource, Permission } from '@bookorbit/types';
import type { BookSeriesIndexSuggestions, SeriesUnnumberedBooks, SetSeriesIndexesResult } from '@bookorbit/types';
import { Auditable } from '../../common/decorators/auditable.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { FindNextSeriesBookDto } from './dto/find-next-series-book.dto';
import { ListSeriesBooksDto } from './dto/list-series-books.dto';
import { ListSeriesDto } from './dto/list-series.dto';
import { SeriesIndexSuggestionsQueryDto, SeriesUnnumberedQueryDto, SetSeriesIndexesDto } from './dto/series-index-suggestions.dto';
import { SeriesNumberingService } from './series-numbering.service';
import { SeriesService } from './series.service';

@Controller('series')
export class SeriesController {
  constructor(
    private readonly seriesService: SeriesService,
    private readonly numbering: SeriesNumberingService,
  ) {}

  @Get()
  findAll(@CurrentUser() user: RequestUser, @Query() dto: ListSeriesDto) {
    return this.seriesService.findAll(user, dto);
  }

  @Get('index-suggestions')
  @RequirePermission(Permission.LibraryEditMetadata)
  suggestIndexes(@CurrentUser() user: RequestUser, @Query() dto: SeriesIndexSuggestionsQueryDto): Promise<BookSeriesIndexSuggestions> {
    return this.numbering.suggestForBook(user, dto.bookId);
  }

  @Get(':seriesId/unnumbered')
  @RequirePermission(Permission.LibraryEditMetadata)
  findUnnumbered(
    @CurrentUser() user: RequestUser,
    @Param('seriesId', ParseIntPipe) seriesId: number,
    @Query() query: SeriesUnnumberedQueryDto,
  ): Promise<SeriesUnnumberedBooks> {
    return this.numbering.findUnnumbered(user, seriesId, query.offset ?? 0);
  }

  @Patch(':seriesId/members/index')
  @RequirePermission(Permission.LibraryEditMetadata)
  @Auditable({
    action: AuditAction.BookBulkEditMetadata,
    resource: AuditResource.Series,
    getResourceId: (req) => parseInt(req.params['seriesId'] as string, 10),
    description: (req) => `Set series positions in series #${req.params['seriesId']}`,
  })
  setIndexes(
    @CurrentUser() user: RequestUser,
    @Param('seriesId', ParseIntPipe) seriesId: number,
    @Body() dto: SetSeriesIndexesDto,
  ): Promise<SetSeriesIndexesResult> {
    return this.numbering.setIndexes(user, seriesId, dto);
  }

  @Get(':seriesId/books')
  findBooks(@CurrentUser() user: RequestUser, @Param('seriesId', ParseIntPipe) seriesId: number, @Query() dto: ListSeriesBooksDto) {
    return this.seriesService.findBooks(user, seriesId, dto);
  }

  @Get(':seriesId/books/:bookId/next')
  findNextBook(
    @CurrentUser() user: RequestUser,
    @Param('seriesId', ParseIntPipe) seriesId: number,
    @Param('bookId', ParseIntPipe) bookId: number,
    @Query() dto: FindNextSeriesBookDto,
  ) {
    return this.seriesService.findNextBook(user, seriesId, bookId, dto);
  }
}
