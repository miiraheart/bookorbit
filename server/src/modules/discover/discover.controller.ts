import { createReadStream } from 'node:fs';

import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Post, Put, Query, Res } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import type { FastifyReply } from 'fastify';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import {
  DiscoverCoverQueryDto,
  DiscoverGridQueryDto,
  DiscoverHiddenEntryDto,
  DiscoverHiddenKeyQueryDto,
  DiscoverHiddenKindParamDto,
  DiscoverPreferencesDto,
  DiscoverTabQueryDto,
} from './dto/discover-tab-query.dto';
import { DiscoverCoverService } from './discover-cover.service';
import { DiscoverBookService } from './discover-book.service';
import { DiscoverListsService } from './discover-lists.service';
import { DiscoverPageService } from './discover-page.service';
import { DiscoverService } from './discover.service';

/**
 * Open to every signed-in user: it reads stored feeds and the caller's own library. Opening a list or a
 * book may read one Goodreads page on demand, within the caller's allowance; preferences are the caller's own.
 */
@Controller('discover')
export class DiscoverController {
  constructor(
    private readonly discover: DiscoverService,
    private readonly pages: DiscoverPageService,
    private readonly lists: DiscoverListsService,
    private readonly books: DiscoverBookService,
    private readonly covers: DiscoverCoverService,
  ) {}

  /** A Discover cover from BookOrbit's own cache (fetched once from its store), kept by the browser for a year. */
  @Get('cover')
  @RouteConfig({ compress: false })
  async cover(@Query() query: DiscoverCoverQueryDto, @Res() reply: FastifyReply) {
    const path = await this.covers.file(query.u);
    if (!path) throw new NotFoundException('No cover');
    reply.header('Cache-Control', 'private, max-age=31536000, immutable');
    reply.type('image/webp');
    return reply.send(createReadStream(path));
  }

  @Get()
  overview(@CurrentUser() user: RequestUser) {
    return this.discover.overview(user);
  }

  @Get('tabs/:tab')
  tab(@CurrentUser() user: RequestUser, @Param('tab') tab: string, @Query() query: DiscoverTabQueryDto) {
    return this.pages.page(user, tab, query.lang ?? 'all');
  }

  @Get('shelves/:id')
  shelf(@CurrentUser() user: RequestUser, @Param('id') id: string, @Query() query: DiscoverGridQueryDto) {
    return this.pages.grid(user, id, query.tab ?? 'all', query.lang ?? 'all', query.sort ?? 'rank');
  }

  @Get('lists/:id')
  list(@CurrentUser() user: RequestUser, @Param('id') id: string, @Query() query: DiscoverTabQueryDto) {
    return this.lists.page(user, id, query.lang === 'fr');
  }

  @Post('lists/:id/more')
  @HttpCode(200)
  listMore(@CurrentUser() user: RequestUser, @Param('id') id: string, @Query() query: DiscoverTabQueryDto) {
    return this.lists.more(user, id, query.lang === 'fr');
  }

  @Get('books/:goodreadsId')
  book(@CurrentUser() user: RequestUser, @Param('goodreadsId') goodreadsId: string, @Query() query: DiscoverTabQueryDto) {
    return this.books.book(user, goodreadsId, query.lang === 'fr');
  }

  @Get('preferences')
  preferences(@CurrentUser() user: RequestUser) {
    return this.discover.preferences(user);
  }

  @Put('preferences')
  savePreferences(@CurrentUser() user: RequestUser, @Body() body: DiscoverPreferencesDto) {
    return this.discover.savePreferences(user, body);
  }

  @Post('preferences/hidden/:kind')
  @HttpCode(200)
  hide(@CurrentUser() user: RequestUser, @Param() params: DiscoverHiddenKindParamDto, @Body() body: DiscoverHiddenEntryDto) {
    return this.discover.hide(user, params.kind, body);
  }

  @Delete('preferences/hidden/:kind')
  unhide(@CurrentUser() user: RequestUser, @Param() params: DiscoverHiddenKindParamDto, @Query() query: DiscoverHiddenKeyQueryDto) {
    return this.discover.unhide(user, params.kind, query.key);
  }
}
