import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post } from '@nestjs/common';
import { AuditAction, AuditResource, Permission } from '@bookorbit/types';

import { Auditable } from '../../common/decorators/auditable.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { BookCompletionService } from './book-completion.service';
import { BookRequestBulkService } from './book-request-bulk.service';
import { CreateBulkRequestDto } from './dto/create-bulk-request.dto';

/**
 * Many books asked for at once, and books asked for "complete". Their own paths rather than under
 * `book-requests`, whose `:id` routes would claim them.
 */
@Controller('book-request-batches')
@RequirePermission(Permission.BookRequestAccess)
export class BookRequestBatchController {
  constructor(private readonly bulk: BookRequestBulkService) {}

  @Post()
  @Auditable({
    action: AuditAction.BookRequestCreate,
    resource: AuditResource.BookRequest,
    getResourceId: (_req, body) => (body as { id?: number } | undefined)?.id,
    description: 'Queued a bulk book request',
  })
  create(@Body() dto: CreateBulkRequestDto, @CurrentUser() user: RequestUser) {
    return this.bulk.enqueue(dto, user);
  }

  /** What sending these books would do, with nothing sent: the confirm dialog reads it. */
  @Post('preview')
  @HttpCode(200)
  preview(@Body() dto: CreateBulkRequestDto, @CurrentUser() user: RequestUser) {
    return this.bulk.preview(dto, user);
  }

  @Get(':id')
  get(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: RequestUser) {
    return this.bulk.getBatch(id, user);
  }
}

@Controller('book-completions')
@RequirePermission(Permission.BookRequestAccess)
export class BookCompletionController {
  constructor(private readonly completions: BookCompletionService) {}

  @Get()
  list(@CurrentUser() user: RequestUser) {
    return this.completions.list(user);
  }
}
