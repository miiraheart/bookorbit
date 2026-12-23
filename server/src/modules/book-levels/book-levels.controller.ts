import { Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { Permission, type BookLevelsWordList } from '@bookorbit/types';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { BookLevelsService } from './book-levels.service';

/** The French word list the reading levels are measured with, importing it, and measuring the books with it. */
@Controller('admin/book-levels')
@RequirePermission(Permission.ManageMetadataConfig)
export class BookLevelsController {
  constructor(private readonly levels: BookLevelsService) {}

  @Get('word-list')
  wordList(): Promise<BookLevelsWordList> {
    return this.levels.wordList();
  }

  /** Reads the configured file in a run on the Jobs page; the file of the list already stored changes nothing. */
  @Post('word-list/import')
  @HttpCode(HttpStatus.ACCEPTED)
  async import(@CurrentUser() user: RequestUser): Promise<BookLevelsWordList> {
    await this.levels.request('import', 'manual', user.id);
    return this.levels.wordList();
  }

  /** Measures the books whose level no longer holds, with the stored list only, in a run on the Jobs page. */
  @Post('measure')
  @HttpCode(HttpStatus.ACCEPTED)
  async measure(@CurrentUser() user: RequestUser): Promise<BookLevelsWordList> {
    await this.levels.request('measure', 'manual', user.id);
    return this.levels.wordList();
  }
}
