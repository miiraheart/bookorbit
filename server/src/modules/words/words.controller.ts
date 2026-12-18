import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Permission } from '@bookorbit/types';
import type { SavedLemma, Word, WordListResponse, WordLookupResult, WordSession, WordsInfo } from '@bookorbit/types';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ForbidPermission } from '../../common/decorators/forbid-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { SavedLemmasQueryDto, SaveWordDto, StartSessionDto, UpdateSessionDto, UpdateWordDto, WordListQueryDto, WordLookupDto } from './dto/words.dto';
import { WordsLookupService } from './words-lookup.service';
import { WordsService } from './words.service';

/** A reader's own vocabulary. Every route acts on the signed-in reader's words only. */
@Controller('words')
@ForbidPermission(Permission.DemoRestricted, 'Demo-restricted account cannot save words')
export class WordsController {
  constructor(
    private readonly words: WordsService,
    private readonly lookups: WordsLookupService,
  ) {}

  @Get('info')
  info(): WordsInfo {
    return { provider: this.lookups.providerStatus() };
  }

  @Post('lookup')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  lookup(@Body() dto: WordLookupDto): Promise<WordLookupResult> {
    return this.lookups.lookup(dto);
  }

  @Get('lemmas')
  savedLemmas(@CurrentUser() user: RequestUser, @Query() query: SavedLemmasQueryDto): Promise<SavedLemma[]> {
    return this.words.savedLemmas(user, query.bookId);
  }

  @Get('sessions')
  sessions(@CurrentUser() user: RequestUser): Promise<WordSession[]> {
    return this.words.sessions(user);
  }

  @Get('sessions/active')
  async activeSession(@CurrentUser() user: RequestUser): Promise<{ session: WordSession | null }> {
    return { session: await this.words.activeSession(user) };
  }

  @Post('sessions')
  startSession(@CurrentUser() user: RequestUser, @Body() dto: StartSessionDto): Promise<WordSession> {
    return this.words.startSession(user, dto.title);
  }

  @Patch('sessions/:id')
  updateSession(@CurrentUser() user: RequestUser, @Param('id', ParseIntPipe) id: number, @Body() dto: UpdateSessionDto): Promise<WordSession> {
    return this.words.updateSession(user, id, dto);
  }

  @Delete('occurrences/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeOccurrence(@CurrentUser() user: RequestUser, @Param('id', ParseIntPipe) id: number): Promise<void> {
    return this.words.removeOccurrence(user, id);
  }

  @Get()
  list(@CurrentUser() user: RequestUser, @Query() query: WordListQueryDto): Promise<WordListResponse> {
    return this.words.list(user, query);
  }

  @Post()
  save(@CurrentUser() user: RequestUser, @Body() dto: SaveWordDto): Promise<Word> {
    return this.words.save(user, dto);
  }

  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id', ParseIntPipe) id: number): Promise<Word> {
    return this.words.get(user, id);
  }

  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('id', ParseIntPipe) id: number, @Body() dto: UpdateWordDto): Promise<Word> {
    return this.words.update(user, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@CurrentUser() user: RequestUser, @Param('id', ParseIntPipe) id: number): Promise<void> {
    return this.words.remove(user, id);
  }
}
