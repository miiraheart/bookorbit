import { Controller, Get, Param, ParseIntPipe, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { withRequestAbort } from '../../common/utils/request-abort.utils';
import { AuthorWorksService } from './author-works.service';

/** Open to whoever can open the author or the book: the services check that, and nothing here writes. */
@Controller()
export class AuthorWorksController {
  constructor(private readonly works: AuthorWorksService) {}

  @Get('authors/:id/works')
  forAuthor(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseIntPipe) id: number,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return withRequestAbort(request, reply, (signal) => this.works.forAuthor(user, id, signal));
  }

  @Get('books/:bookId/author-works')
  forBook(
    @CurrentUser() user: RequestUser,
    @Param('bookId', ParseIntPipe) bookId: number,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return withRequestAbort(request, reply, (signal) => this.works.forBook(user, bookId, signal));
  }
}
