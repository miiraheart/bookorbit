import { Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { Permission, type BookLevelsWordList } from '@bookorbit/types';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { BookLevelsService } from './book-levels.service';

/** The French word list the reading levels are measured with: what is imported, and importing it again. */
@Controller('admin/book-levels/word-list')
@RequirePermission(Permission.ManageMetadataConfig)
export class BookLevelsController {
  constructor(private readonly levels: BookLevelsService) {}

  @Get()
  wordList(): Promise<BookLevelsWordList> {
    return this.levels.wordList();
  }

  /** Reads the configured file in a run on the Jobs page; a file already imported is left as it is. */
  @Post('import')
  @HttpCode(HttpStatus.ACCEPTED)
  async import(@CurrentUser() user: RequestUser): Promise<BookLevelsWordList> {
    await this.levels.request('manual', user.id);
    return this.levels.wordList();
  }
}
