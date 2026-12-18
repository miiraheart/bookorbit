import { Body, Controller, Get, Header, Param, ParseIntPipe, Put, Query } from '@nestjs/common';
import type { CompanionBookOverview, CompanionEntityDetail, CompanionEntityPage, CompanionEntry } from '@bookorbit/types';

import { InteractiveOnly } from '../../common/decorators/api-key-policy.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { CompanionEntitiesQueryDto, CompanionFileQueryDto, CompanionPositionDto } from './dto/story-companion.dto';
import { StoryCompanionService } from './story-companion.service';

const NO_STORE = 'private, no-store';

/**
 * Constellations: a book's story guide cut at where the signed-in reader is. Nothing past her place
 * is sent, and nothing is cached, since two readers of one book see different cuts.
 */
@Controller('companion')
@InteractiveOnly()
export class StoryCompanionController {
  constructor(private readonly service: StoryCompanionService) {}

  @Get('books/:bookId/entry')
  @Header('Cache-Control', NO_STORE)
  async entry(@Param('bookId', ParseIntPipe) bookId: number, @CurrentUser() user: RequestUser): Promise<CompanionEntry> {
    return await this.service.entry(bookId, user);
  }

  @Get('books/:bookId')
  @Header('Cache-Control', NO_STORE)
  async overview(
    @Param('bookId', ParseIntPipe) bookId: number,
    @Query() query: CompanionFileQueryDto,
    @CurrentUser() user: RequestUser,
  ): Promise<CompanionBookOverview> {
    return await this.service.overview(bookId, query.fileId, user);
  }

  @Get('books/:bookId/entities')
  @Header('Cache-Control', NO_STORE)
  async entities(
    @Param('bookId', ParseIntPipe) bookId: number,
    @Query() query: CompanionEntitiesQueryDto,
    @CurrentUser() user: RequestUser,
  ): Promise<CompanionEntityPage> {
    return await this.service.entities(bookId, query.fileId, { sort: query.sort ?? 'weight', kind: query.kind, cursor: query.cursor }, user);
  }

  @Get('books/:bookId/entities/:id')
  @Header('Cache-Control', NO_STORE)
  async entity(
    @Param('bookId', ParseIntPipe) bookId: number,
    @Param('id') id: string,
    @Query() query: CompanionFileQueryDto,
    @CurrentUser() user: RequestUser,
  ): Promise<CompanionEntityDetail> {
    return await this.service.entity(bookId, query.fileId, id, user);
  }

  @Put('position/:bookId')
  @Header('Cache-Control', NO_STORE)
  async setPosition(
    @Param('bookId', ParseIntPipe) bookId: number,
    @Body() body: CompanionPositionDto,
    @CurrentUser() user: RequestUser,
  ): Promise<CompanionEntry> {
    return await this.service.setPosition(bookId, body, user);
  }
}
