import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { BOOK_REQUEST_MEDIA_KINDS } from '@bookorbit/types';
import type {
  BookRequestMediaKind,
  FollowAuthorPayload,
  FollowSeriesPayload,
  MonitorVolumePayload,
  UpdateWatchPayload,
  WatchScope,
} from '@bookorbit/types';

const SCOPES: WatchScope[] = ['alerts', 'download'];

export class CutoffTiersDto {
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(20)
  ebook?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(20)
  audiobook?: number | null;
}

export class FollowSeriesDto implements FollowSeriesPayload {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(2)
  @IsIn(BOOK_REQUEST_MEDIA_KINDS, { each: true })
  formats!: BookRequestMediaKind[];

  @IsIn(SCOPES)
  scope!: WatchScope;

  @IsBoolean()
  includeMissing!: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => CutoffTiersDto)
  cutoffTiers?: CutoffTiersDto;

  @IsOptional()
  @IsBoolean()
  alertBelowWish?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  language?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(730)
  patienceDays?: number | null;
}

export class MonitorVolumeDto implements MonitorVolumePayload {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(2)
  @IsIn(BOOK_REQUEST_MEDIA_KINDS, { each: true })
  formats!: BookRequestMediaKind[];

  @IsIn(SCOPES)
  scope!: WatchScope;

  @IsOptional()
  @ValidateNested()
  @Type(() => CutoffTiersDto)
  cutoffTiers?: CutoffTiersDto;

  @IsOptional()
  @IsBoolean()
  alertBelowWish?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(730)
  patienceDays?: number | null;
}

export class UpdateWatchDto implements UpdateWatchPayload {
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(2)
  @IsIn(BOOK_REQUEST_MEDIA_KINDS, { each: true })
  formats?: BookRequestMediaKind[];

  @IsOptional()
  @IsIn(SCOPES)
  scope?: WatchScope;

  @IsOptional()
  @IsBoolean()
  includeMissing?: boolean;

  @IsOptional()
  @IsBoolean()
  alertBelowWish?: boolean;

  @IsOptional()
  @IsISO8601()
  pausedUntil?: string | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => CutoffTiersDto)
  cutoffTiers?: CutoffTiersDto;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(730)
  patienceDays?: number | null;
}

export class CalendarQueryDto {
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to?: string;
}

export class FollowAuthorDto implements FollowAuthorPayload {
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9-]{0,199}$/)
  slug!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(2)
  @IsIn(BOOK_REQUEST_MEDIA_KINDS, { each: true })
  formats!: BookRequestMediaKind[];

  @IsIn(SCOPES)
  scope!: WatchScope;

  @IsOptional()
  @ValidateNested()
  @Type(() => CutoffTiersDto)
  cutoffTiers?: CutoffTiersDto;

  @IsOptional()
  @IsBoolean()
  alertBelowWish?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(730)
  patienceDays?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  language?: string | null;
}

export class AuthorSearchDto {
  @IsString()
  @MaxLength(200)
  q!: string;
}
