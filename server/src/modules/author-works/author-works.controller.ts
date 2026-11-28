import { Controller, Get, Param, ParseIntPipe } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { AuthorWorksService } from './author-works.service';

/** Open to whoever can open the author or the book: the services check that, and nothing here writes. */
@Controller()
export class AuthorWorksController {
  constructor(private readonly works: AuthorWorksService) {}

  @Get('authors/:id/works')
  forAuthor(@CurrentUser() user: RequestUser, @Param('id', ParseIntPipe) id: number) {
    return this.works.forAuthor(user, id);
  }

  @Get('books/:bookId/author-works')
  forBook(@CurrentUser() user: RequestUser, @Param('bookId', ParseIntPipe) bookId: number) {
    return this.works.forBook(user, bookId);
  }
}
