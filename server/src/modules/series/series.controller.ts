import { Body, Controller, Get, Param, ParseIntPipe, Put, Query } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { FindNextSeriesBookDto } from './dto/find-next-series-book.dto';
import { ListSeriesBooksDto } from './dto/list-series-books.dto';
import { ListSeriesDto } from './dto/list-series.dto';
import { SetSeriesReadingOrderDto } from './dto/set-reading-order.dto';
import { SeriesReadingOrderService } from './series-reading-order.service';
import { SeriesService } from './series.service';

@Controller('series')
export class SeriesController {
  constructor(
    private readonly seriesService: SeriesService,
    private readonly readingOrder: SeriesReadingOrderService,
  ) {}

  @Get()
  findAll(@CurrentUser() user: RequestUser, @Query() dto: ListSeriesDto) {
    return this.seriesService.findAll(user, dto);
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

  /** This reader's own order: move one position after another, to the start, or back. Nobody else's order changes. */
  @Put(':seriesId/reading-order')
  setReadingOrder(@CurrentUser() user: RequestUser, @Param('seriesId', ParseIntPipe) seriesId: number, @Body() dto: SetSeriesReadingOrderDto) {
    return this.readingOrder.set(user, seriesId, dto);
  }
}
