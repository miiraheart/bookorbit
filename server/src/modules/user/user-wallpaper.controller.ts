import { AuditAction, AuditResource, Permission } from '@bookorbit/types';
import {
  BadRequestException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { FastifyReply } from 'fastify';
import { createReadStream } from 'fs';

import { Auditable } from '../../common/decorators/auditable.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ForbidPermission } from '../../common/decorators/forbid-permission.decorator';
import type { MultipartRequest } from '../../common/types/multipart-request';
import type { RequestUser } from '../../common/types/request-user';
import { isMultipartFileTooLargeError } from './user.controller';
import { MAX_USER_WALLPAPER_BYTES, UserWallpaperService } from './user-wallpaper.service';

const TOO_LARGE = 'Image exceeds 10 MB limit';
export const WALLPAPER_UPLOAD_THROTTLE = { default: { limit: 6, ttl: 60_000 } };

@Controller('users')
export class UserWallpaperController {
  constructor(private readonly wallpapers: UserWallpaperService) {}

  @Post('me/wallpaper')
  @Throttle(WALLPAPER_UPLOAD_THROTTLE)
  @ForbidPermission(Permission.DemoRestricted, 'Demo-restricted account cannot edit account settings')
  @Auditable({
    action: AuditAction.UserSelfUpdate,
    resource: AuditResource.User,
    getResourceId: (req) => (req as unknown as { user?: { id: number } }).user?.id,
    description: () => 'User uploaded a wallpaper',
  })
  async uploadMyWallpaper(@CurrentUser() user: RequestUser, @Req() req: MultipartRequest) {
    let buffer: Buffer;
    try {
      const data = await req.file({ limits: { fileSize: MAX_USER_WALLPAPER_BYTES } });
      if (!data) throw new BadRequestException('No file provided');
      buffer = await data.toBuffer();
    } catch (error) {
      if (isMultipartFileTooLargeError(error)) throw new BadRequestException(TOO_LARGE);
      throw error;
    }
    return this.wallpapers.upload(user.id, buffer);
  }

  @Delete('me/wallpaper')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ForbidPermission(Permission.DemoRestricted, 'Demo-restricted account cannot edit account settings')
  @Auditable({
    action: AuditAction.UserSelfUpdate,
    resource: AuditResource.User,
    getResourceId: (req) => (req as unknown as { user?: { id: number } }).user?.id,
    description: () => 'User removed their wallpaper',
  })
  async deleteMyWallpaper(@CurrentUser() user: RequestUser): Promise<void> {
    await this.wallpapers.remove(user.id);
  }

  @Get(':id/wallpaper')
  async getWallpaper(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseIntPipe) id: number,
    @Res() reply: FastifyReply,
    @Query('v') version?: string,
    @Headers('if-none-match') ifNoneMatch?: string,
    @Headers('if-modified-since') ifModifiedSince?: string,
  ) {
    if (id !== user.id) throw new ForbiddenException('A wallpaper is only readable by its owner');
    const stored = await this.wallpapers.find(user.id);
    if (!stored) {
      reply.status(404).send({ message: 'No wallpaper' });
      return;
    }

    const etag = `"${stored.version}"`;
    reply.header('ETag', etag);
    reply.header('Last-Modified', stored.modifiedAt.toUTCString());
    reply.header('Cache-Control', version === String(stored.version) ? 'private, max-age=31536000, immutable' : 'private, no-cache');

    const sinceMs = ifModifiedSince ? Date.parse(ifModifiedSince) : Number.NaN;
    const notModified = ifNoneMatch !== undefined ? ifNoneMatch === etag : Math.floor(stored.version / 1000) * 1000 <= sinceMs;
    if (notModified) {
      reply.status(304).send();
      return;
    }

    reply.type('image/webp');
    reply.send(createReadStream(stored.path));
  }
}
