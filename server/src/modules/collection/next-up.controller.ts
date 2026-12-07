import { Body, Controller, Delete, Get, Post, Put } from '@nestjs/common';

import { AuditAction, AuditResource } from '@bookorbit/types';
import { Auditable } from '../../common/decorators/auditable.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { NextUpAddDto, NextUpBookIdsDto } from './dto/next-up.dto';
import { NextUpService } from './next-up.service';

function queueCollectionId(res: unknown): number | undefined {
  return (res as { collectionId?: number | null })?.collectionId ?? undefined;
}

@Controller('next-up')
export class NextUpController {
  constructor(private readonly nextUpService: NextUpService) {}

  @Get()
  getState(@CurrentUser() user: RequestUser) {
    return this.nextUpService.getState(user);
  }

  @Post('books')
  @Auditable({
    action: AuditAction.CollectionBooksAdd,
    resource: AuditResource.Collection,
    getResourceId: (_, res: unknown) => queueCollectionId(res),
    description: (req) => `Added books to Next Up (${(req.body as { position?: string }).position ?? 'end'})`,
  })
  addBooks(@Body() dto: NextUpAddDto, @CurrentUser() user: RequestUser) {
    const { position, ...selection } = dto;
    return this.nextUpService.addBooks(selection, position ?? 'end', user);
  }

  @Delete('books')
  @Auditable({
    action: AuditAction.CollectionBooksRemove,
    resource: AuditResource.Collection,
    getResourceId: (_, res: unknown) => queueCollectionId(res),
    description: () => 'Removed books from Next Up',
  })
  removeBooks(@Body() dto: NextUpBookIdsDto, @CurrentUser() user: RequestUser) {
    return this.nextUpService.removeBooks(dto.bookIds, user);
  }

  @Put('order')
  reorder(@Body() dto: NextUpBookIdsDto, @CurrentUser() user: RequestUser) {
    return this.nextUpService.reorder(dto.bookIds, user);
  }
}
