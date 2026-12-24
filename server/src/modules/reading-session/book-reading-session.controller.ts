import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post, Query } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ResolvesMergedBook } from '../../common/decorators/resolves-merged-book.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { CreateManualReadingSessionDto } from './dto/create-manual-reading-session.dto';
import { ListBookReadingSessionsDto } from './dto/list-book-reading-sessions.dto';
import { ReadingSessionService } from './reading-session.service';
import { SessionPositionService } from './session-position.service';

@Controller('books')
export class BookReadingSessionController {
  constructor(
    private readonly service: ReadingSessionService,
    private readonly positions: SessionPositionService,
  ) {}

  @ResolvesMergedBook({ params: ['bookId'] })
  @Get(':bookId/sessions')
  listSessions(@Param('bookId', ParseIntPipe) bookId: number, @Query() query: ListBookReadingSessionsDto, @CurrentUser() user: RequestUser) {
    return this.service.listByBook(bookId, user, query);
  }

  @ResolvesMergedBook({ params: ['bookId'] })
  @Post(':bookId/sessions')
  createSession(@Param('bookId', ParseIntPipe) bookId: number, @Body() dto: CreateManualReadingSessionDto, @CurrentUser() user: RequestUser) {
    return this.service.createManualSession(bookId, dto, user);
  }

  @ResolvesMergedBook({ params: ['bookId'] })
  @Post(':bookId/sessions/:sessionId/continue')
  @HttpCode(200)
  continueFromSession(
    @Param('bookId', ParseIntPipe) bookId: number,
    @Param('sessionId', ParseIntPipe) sessionId: number,
    @CurrentUser() user: RequestUser,
  ) {
    return this.positions.continueFrom(bookId, sessionId, user);
  }

  @ResolvesMergedBook({ params: ['bookId'] })
  @Get(':bookId/sessions/:sessionId/deletion')
  previewDeletion(
    @Param('bookId', ParseIntPipe) bookId: number,
    @Param('sessionId', ParseIntPipe) sessionId: number,
    @CurrentUser() user: RequestUser,
  ) {
    return this.positions.previewDeletion(bookId, sessionId, user);
  }

  @ResolvesMergedBook({ params: ['bookId'] })
  @Post(':bookId/sessions/:sessionId/delete-and-restore')
  @HttpCode(200)
  deleteAndRestore(
    @Param('bookId', ParseIntPipe) bookId: number,
    @Param('sessionId', ParseIntPipe) sessionId: number,
    @CurrentUser() user: RequestUser,
  ) {
    return this.positions.deleteAndRestore(bookId, sessionId, user);
  }

  @ResolvesMergedBook({ params: ['bookId'] })
  @Delete(':bookId/sessions/:sessionId')
  @HttpCode(204)
  async deleteSession(
    @Param('bookId', ParseIntPipe) bookId: number,
    @Param('sessionId', ParseIntPipe) sessionId: number,
    @CurrentUser() user: RequestUser,
  ) {
    await this.service.deleteSessionByBook(bookId, sessionId, user);
  }
}
