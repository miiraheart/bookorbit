import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';

import { Permission } from '@bookorbit/types';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ForbidPermission } from '../../common/decorators/forbid-permission.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { BookFileExtensionService } from './book-file-extension.service';
import { StartBookFileExtensionRunDto } from './dto/start-book-file-extension-run.dto';

/** Library access is checked per file in the service: a batch can span several libraries. */
@Controller('book-files/extension-fixes')
export class BookFileExtensionController {
  constructor(private readonly service: BookFileExtensionService) {}

  @Get('preview')
  @RequirePermission(Permission.ManageLibraries)
  preview(@CurrentUser() user: RequestUser) {
    return this.service.preview(user);
  }

  @Get('history')
  @RequirePermission(Permission.ManageLibraries)
  history(@CurrentUser() user: RequestUser) {
    return this.service.history(user);
  }

  @Post('runs')
  @RequirePermission(Permission.ManageLibraries)
  @ForbidPermission(Permission.DemoRestricted, 'Demo-restricted account cannot rename files')
  start(@Body() dto: StartBookFileExtensionRunDto, @CurrentUser() user: RequestUser) {
    return this.service.startRun(dto.fileIds, user);
  }

  @Post('batches/:batchId/undo')
  @RequirePermission(Permission.ManageLibraries)
  @ForbidPermission(Permission.DemoRestricted, 'Demo-restricted account cannot rename files')
  undo(@Param('batchId', ParseUUIDPipe) batchId: string, @CurrentUser() user: RequestUser) {
    return this.service.startUndo(batchId, user);
  }
}
