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
  StreamableFile,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ANKI_DEFAULT_DECK_NAME, Permission } from '@bookorbit/types';
import type {
  AnkiNotesPage,
  SavedLemma,
  Word,
  WordAiAnswer,
  WordListResponse,
  WordLookupResult,
  WordSession,
  WordsInfo,
  WordBook,
} from '@bookorbit/types';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ForbidPermission } from '../../common/decorators/forbid-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import {
  AnkiNotesQueryDto,
  AnkiSyncedDto,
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
import { WordsExportService } from './words-export.service';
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

  @Get('anki/notes')
  async ankiNotes(@CurrentUser() user: RequestUser, @Query() query: AnkiNotesQueryDto): Promise<AnkiNotesPage> {
    if (query.ids !== undefined) {
      const ids = query.ids
        .split(',')
        .map((id) => Number(id))
        .filter((id) => Number.isInteger(id) && id > 0);
      return { notes: await this.exports.ankiPayloads(user, ids), nextPage: null };
    }
    if (!query.scope) throw new BadRequestException('Name the words or the scope to send');
    return this.exports.ankiScopePage(user, { scope: query.scope, id: query.id }, query.page ?? 1);
  }

  @Post('anki/synced')
  @HttpCode(HttpStatus.NO_CONTENT)
  ankiSynced(@CurrentUser() user: RequestUser, @Body() dto: AnkiSyncedDto): Promise<void> {
    return this.words.markAnkiSynced(user, dto);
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
