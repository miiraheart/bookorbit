import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { Throttle } from '@nestjs/throttler';
import { ANKI_DEFAULT_DECK_NAME, ANKI_IDS_PER_PACKAGE, Permission } from '@bookorbit/types';
import type { SavedLemma, Word, WordAiAnswer, WordListResponse, WordLookupResult, WordSession, WordsInfo, WordBook } from '@bookorbit/types';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ForbidPermission } from '../../common/decorators/forbid-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import {
  AnkiPackageQueryDto,
  ApkgExportQueryDto,
  ClipQueryDto,
  ExportQueryDto,
  SavedLemmasQueryDto,
  SaveWordDto,
  StartSessionDto,
  UpdateSessionDto,
  UpdateWordDto,
  WordAiDto,
  WordListQueryDto,
  WordLookupDto,
} from './dto/words.dto';
import { WordsAiService } from './words-ai.service';
import { WordsAudioService } from './words-audio.service';
import { WordsExportService, type AnkiPackageSource } from './words-export.service';
import { WordsLookupService } from './words-lookup.service';
import { WordsService } from './words.service';

/** A reader's own vocabulary. Every route acts on the signed-in reader's words only. */
@Controller('words')
@ForbidPermission(Permission.DemoRestricted, 'Demo-restricted account cannot save words')
export class WordsController {
  constructor(
    private readonly words: WordsService,
    private readonly lookups: WordsLookupService,
    private readonly ai: WordsAiService,
    private readonly audio: WordsAudioService,
    private readonly exports: WordsExportService,
  ) {}

  @Get('info')
  async info(): Promise<WordsInfo> {
    return { ...(await this.ai.appInfo()), provider: this.lookups.providerStatus() };
  }

  @Post('lookup')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  lookup(@Body() dto: WordLookupDto): Promise<WordLookupResult> {
    return this.lookups.lookup(dto);
  }

  @Post('ai')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  answer(@CurrentUser() user: RequestUser, @Body() dto: WordAiDto): Promise<WordAiAnswer> {
    return this.ai.answer(user, dto);
  }

  @Get('lemmas')
  savedLemmas(@CurrentUser() user: RequestUser, @Query() query: SavedLemmasQueryDto): Promise<SavedLemma[]> {
    return this.words.savedLemmas(user, query.bookId);
  }

  @Get('books')
  books(@CurrentUser() user: RequestUser): Promise<WordBook[]> {
    return this.words.savedBooks(user);
  }

  /** The package AnkiConnect imports on the reader's Mac; its note count is in X-Notes, the next page of a scope in X-Next-Page. */
  @Get('anki/package')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async ankiPackage(
    @CurrentUser() user: RequestUser,
    @Query() query: AnkiPackageQueryDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<StreamableFile> {
    const deck = query.deck?.trim() || ANKI_DEFAULT_DECK_NAME;
    let source: AnkiPackageSource;
    if (query.ids !== undefined) {
      const ids = query.ids
        .split(',')
        .map((id) => Number(id))
        .filter((id) => Number.isInteger(id) && id > 0);
      if (ids.length === 0 || ids.length > ANKI_IDS_PER_PACKAGE) throw new BadRequestException(`Name 1 to ${ANKI_IDS_PER_PACKAGE} words`);
      source = { ids };
    } else if (query.scope) {
      source = { scope: query.scope, id: query.id, page: query.page ?? 1 };
    } else {
      throw new BadRequestException('Name the words or the scope to send');
    }
    const built = await this.exports.ankiPackage(user, source, deck);
    void reply.header('X-Notes', String(built.notes));
    if (built.nextPage !== null) void reply.header('X-Next-Page', String(built.nextPage));
    return new StreamableFile(built.bytes, { type: 'application/apkg', length: built.bytes.length });
  }

  @Get('export.apkg')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  async exportApkg(@CurrentUser() user: RequestUser, @Query() query: ApkgExportQueryDto): Promise<StreamableFile> {
    const bytes = await this.exports.apkg(user, { scope: query.scope, id: query.id }, query.deck?.trim() || ANKI_DEFAULT_DECK_NAME);
    return new StreamableFile(bytes, { type: 'application/apkg', disposition: 'attachment; filename="bookorbit-words.apkg"', length: bytes.length });
  }

  @Get('export.csv')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  async exportCsv(@CurrentUser() user: RequestUser, @Query() query: ExportQueryDto): Promise<StreamableFile> {
    const text = Buffer.from(await this.exports.csv(user, { scope: query.scope, id: query.id }), 'utf8');
    return new StreamableFile(text, {
      type: 'text/csv; charset=utf-8',
      disposition: 'attachment; filename="bookorbit-words.csv"',
      length: text.length,
    });
  }

  @Get('sessions')
  sessions(@CurrentUser() user: RequestUser): Promise<WordSession[]> {
    return this.words.sessions(user);
  }

  @Get('sessions/active')
  async activeSession(@CurrentUser() user: RequestUser): Promise<{ session: WordSession | null }> {
    return { session: await this.words.activeSession(user) };
  }

  @Get('sessions/:id')
  session(@CurrentUser() user: RequestUser, @Param('id', ParseIntPipe) id: number): Promise<WordSession> {
    return this.words.session(user, id);
  }

  @Post('sessions')
  startSession(@CurrentUser() user: RequestUser, @Body() dto: StartSessionDto): Promise<WordSession> {
    return this.words.startSession(user, dto.title);
  }

  @Patch('sessions/:id')
  updateSession(@CurrentUser() user: RequestUser, @Param('id', ParseIntPipe) id: number, @Body() dto: UpdateSessionDto): Promise<WordSession> {
    return this.words.updateSession(user, id, dto);
  }

  /** The narrated sentence a word sits in, for Play before the word is saved. */
  @Get('clip')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async clip(@CurrentUser() user: RequestUser, @Query() query: ClipQueryDto): Promise<StreamableFile> {
    const clip = await this.audio.sentenceClip(user, query.bookId, query.fileId, query.fragment);
    if (!clip) throw new NotFoundException('No narration for this sentence');
    return new StreamableFile(clip, { type: 'audio/mpeg', length: clip.length });
  }

  @Get('occurrences/:id/audio')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async occurrenceAudio(@CurrentUser() user: RequestUser, @Param('id', ParseIntPipe) id: number): Promise<StreamableFile> {
    const clip = await this.audio.occurrenceClip(user, id);
    if (!clip) throw new NotFoundException('No narration for this sentence');
    return new StreamableFile(clip, { type: 'audio/mpeg', length: clip.length });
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
