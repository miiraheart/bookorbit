import { Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { Permission } from '@bookorbit/types';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';

import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { CommunityRatingBackfillService } from './community-rating-backfill.service';

class SampleCommunityRatingsDto {
  @IsOptional() @IsInt() @Min(1) @Max(50) limit?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsInt({ each: true }) bookIds?: number[];
  @IsOptional() @IsBoolean() write?: boolean;
}

class StartCommunityRatingsDto {
  @IsOptional() @IsBoolean() restart?: boolean;
}

@Controller('admin/community-ratings/backfill')
@RequirePermission(Permission.ManageMetadataConfig)
export class CommunityRatingBackfillController {
  constructor(private readonly backfill: CommunityRatingBackfillService) {}

  @Get()
  status() {
    return this.backfill.status();
  }

  @Post('sample')
  @HttpCode(HttpStatus.OK)
  sample(@Body() dto: SampleCommunityRatingsDto) {
    return this.backfill.sample({ limit: dto.limit ?? 20, bookIds: dto.bookIds, write: dto.write === true });
  }

  @Post('start')
  @HttpCode(HttpStatus.OK)
  start(@Body() dto: StartCommunityRatingsDto) {
    return this.backfill.start(dto.restart === true);
  }

  @Post('stop')
  @HttpCode(HttpStatus.OK)
  stop() {
    return this.backfill.stop();
  }
}
