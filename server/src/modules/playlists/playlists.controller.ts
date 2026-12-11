import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { FastifyReply } from 'fastify';
import { createReadStream } from 'fs';

import { PLAYLIST_EXPORT_FORMATS, type PlaylistExportFormat } from '@bookorbit/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { MultipartRequest } from '../../common/types/multipart-request';
import type { RequestUser } from '../../common/types/request-user';
import { isMultipartFileTooLargeError } from '../user/user.controller';
import {
  AddPlaylistBooksDto,
  CreatePlaylistDto,
  MovePlaylistItemsDto,
  PlaylistBulkDto,
  PlaylistImportConfirmDto,
  PlaylistImportPreviewDto,
  RemovePlaylistItemsDto,
  ReorderPlaylistItemsDto,
  ReorderPlaylistsDto,
  UpdatePlaylistDto,
  UpdatePlaylistItemDto,
  UpNextFillDto,
  UpNextUndoDto,
} from './dto/playlist.dto';
import { MAX_PLAYLIST_COVER_BYTES, PlaylistCoverService } from './playlist-cover.service';
import { PlaylistTransferService } from './playlist-transfer.service';
import { PlaylistViewService } from './playlist-view.service';
import { PlaylistsRepository } from './playlists.repository';
import { PlaylistsService } from './playlists.service';
import { UpNextService } from './up-next.service';

const COVER_UPLOAD_THROTTLE = { default: { limit: 6, ttl: 60_000 } };

@Controller('playlists')
export class PlaylistsController {
  constructor(
    private readonly playlists: PlaylistsService,
    private readonly views: PlaylistViewService,
    private readonly transfer: PlaylistTransferService,
    private readonly covers: PlaylistCoverService,
    private readonly repo: PlaylistsRepository,
    private readonly upNext: UpNextService,
  ) {}

  @Get()
  findAll(@CurrentUser() user: RequestUser) {
    return this.playlists.findAll(user);
  }

  @Post()
  create(@Body() dto: CreatePlaylistDto, @CurrentUser() user: RequestUser) {
    return this.playlists.create(dto, user);
  }

  /** Up next, the queue: its rows in Next Up order, the book open now, and what was finished lately. */
  @Get('up-next')
  upNextView(@CurrentUser() user: RequestUser) {
    return this.upNext.view(user);
  }

  @Post('up-next/undo')
  @HttpCode(HttpStatus.OK)
  upNextUndo(@Body() dto: UpNextUndoDto, @CurrentUser() user: RequestUser) {
    return this.upNext.undo(dto.bookId, user);
  }

  @Post('up-next/fill')
  @HttpCode(HttpStatus.OK)
  upNextFill(@Body() dto: UpNextFillDto, @CurrentUser() user: RequestUser) {
    return this.upNext.fill(dto.source, dto.id, dto.mode, user);
  }

  @Get('book-index')
  bookIndex(@CurrentUser() user: RequestUser) {
    return this.views.bookIndex(user);
  }

  @Post('reorder')
  @HttpCode(HttpStatus.NO_CONTENT)
  async reorder(@Body() dto: ReorderPlaylistsDto, @CurrentUser() user: RequestUser): Promise<void> {
    await this.playlists.reorderPlaylists(dto.ids, user);
  }

  @Post('bulk')
  bulk(@Body() dto: PlaylistBulkDto, @CurrentUser() user: RequestUser) {
    if (!dto.playlistIds?.length && !dto.create) throw new BadRequestException('Pick a playlist or name a new one');
    return this.playlists.bulk(dto, user);
  }

  @Post('import/preview')
  importPreview(@Body() dto: PlaylistImportPreviewDto, @CurrentUser() user: RequestUser) {
    return this.transfer.preview(dto, user);
  }

  @Post('import/confirm')
  importConfirm(@Body() dto: PlaylistImportConfirmDto, @CurrentUser() user: RequestUser) {
    return this.transfer.confirm(dto, user);
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: RequestUser) {
    return this.playlists.findOne(id, user);
  }

  @Patch(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdatePlaylistDto, @CurrentUser() user: RequestUser) {
    return this.playlists.update(id, dto, user);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: RequestUser): Promise<void> {
    await this.playlists.remove(id, user);
  }

  @Get(':id/items')
  items(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: RequestUser) {
    return this.playlists.items(id, user);
  }

  /** Adds books in the order given. One call for a card, a selection or a whole series. */
  @Post(':id/items')
  addBooks(@Param('id', ParseIntPipe) id: number, @Body() dto: AddPlaylistBooksDto, @CurrentUser() user: RequestUser) {
    if (dto.bookIds.length === 0 && !dto.wanted?.length) throw new BadRequestException('Name at least one book');
    return this.playlists.addBooks(id, dto, user);
  }

  @Delete(':id/items')
  removeItems(@Param('id', ParseIntPipe) id: number, @Body() dto: RemovePlaylistItemsDto, @CurrentUser() user: RequestUser) {
    return this.playlists.removeItems(id, dto, user);
  }

  @Put(':id/items/order')
  @HttpCode(HttpStatus.NO_CONTENT)
  async reorderItems(@Param('id', ParseIntPipe) id: number, @Body() dto: ReorderPlaylistItemsDto, @CurrentUser() user: RequestUser): Promise<void> {
    await this.playlists.reorderItems(id, dto.itemIds, user);
  }

  @Post(':id/items/move')
  moveItems(@Param('id', ParseIntPipe) id: number, @Body() dto: MovePlaylistItemsDto, @CurrentUser() user: RequestUser) {
    return this.playlists.moveItems(id, dto, user);
  }

  @Patch(':id/items/:itemId')
  updateItem(
    @Param('id', ParseIntPipe) id: number,
    @Param('itemId', ParseIntPipe) itemId: number,
    @Body() dto: UpdatePlaylistItemDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.playlists.updateItem(id, itemId, dto, user);
  }

  @Get(':id/next')
  async next(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: RequestUser, @Query('mode') mode?: string) {
    const playlist = await this.playlists.ownedOrThrow(id, user);
    return { item: await this.views.next(user, playlist, mode === 'audio' ? 'audio' : 'any') };
  }

  @Post(':id/freeze')
  freeze(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: RequestUser) {
    return this.playlists.freeze(id, user);
  }

  @Post(':id/duplicate')
  duplicate(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: RequestUser) {
    return this.playlists.duplicate(id, user);
  }

  @Get(':id/export')
  async export(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: RequestUser,
    @Res() reply: FastifyReply,
    @Query('format') format?: string,
  ) {
    const chosen = (format ?? 'csv') as PlaylistExportFormat;
    if (!PLAYLIST_EXPORT_FORMATS.includes(chosen)) throw new BadRequestException(`format must be one of ${PLAYLIST_EXPORT_FORMATS.join(', ')}`);
    const file = await this.transfer.export(id, chosen, user);
    reply.header('Content-Type', file.contentType);
    reply.header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
    reply.send(file.body);
  }

  @Post(':id/cover')
  @Throttle(COVER_UPLOAD_THROTTLE)
  async uploadCover(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: RequestUser, @Req() req: MultipartRequest) {
    await this.playlists.ownedOrThrow(id, user);
    let buffer: Buffer;
    try {
      const data = await req.file({ limits: { fileSize: MAX_PLAYLIST_COVER_BYTES } });
      if (!data) throw new BadRequestException('No file provided');
      buffer = await data.toBuffer();
    } catch (error) {
      if (isMultipartFileTooLargeError(error)) throw new BadRequestException('Image exceeds 10 MB limit');
      throw error;
    }
    const version = await this.covers.save(user.id, id, buffer);
    await this.repo.update(id, user.id, { coverMode: 'custom', coverVersion: version });
    return { coverVersion: version };
  }

  @Delete(':id/cover')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteCover(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: RequestUser): Promise<void> {
    await this.playlists.ownedOrThrow(id, user);
    await this.covers.remove(user.id, id);
    await this.repo.update(id, user.id, { coverMode: 'mosaic', coverVersion: 0 });
  }

  @Get(':id/cover')
  async getCover(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: RequestUser,
    @Res() reply: FastifyReply,
    @Query('v') version?: string,
    @Headers('if-none-match') ifNoneMatch?: string,
  ) {
    const playlist = await this.playlists.ownedOrThrow(id, user);
    const stored = playlist.coverMode === 'custom' ? await this.covers.find(user.id, id) : null;
    if (!stored) {
      reply.status(404).send({ message: 'No cover' });
      return;
    }
    const etag = `"${playlist.coverVersion}"`;
    reply.header('ETag', etag);
    reply.header('Cache-Control', version === String(playlist.coverVersion) ? 'private, max-age=31536000, immutable' : 'private, no-cache');
    if (ifNoneMatch === etag) {
      reply.status(304).send();
      return;
    }
    reply.type('image/webp');
    reply.send(createReadStream(stored.path));
  }
}
