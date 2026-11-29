import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import type { ReadingSessionListKind, ReadingSessionSourceBucket } from '@bookorbit/types';
import { READING_SESSION_LIST_KINDS, READING_SESSION_LIST_PAGE_SIZE_MAX, READING_SESSION_SOURCE_BUCKETS } from '@bookorbit/types';

export class ReadingSessionListQueryDto {
  @IsOptional()
  @IsIn(READING_SESSION_SOURCE_BUCKETS)
  source?: ReadingSessionSourceBucket;

  @IsOptional()
  @IsIn(READING_SESSION_LIST_KINDS)
  kind?: ReadingSessionListKind;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(READING_SESSION_LIST_PAGE_SIZE_MAX)
  limit?: number;
}
