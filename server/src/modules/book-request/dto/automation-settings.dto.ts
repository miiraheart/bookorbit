import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import {
  BOOK_REQUEST_IMPORT_FORMATS,
  MAX_AUTO_GRAB_ATTEMPTS_LIMIT,
  MAX_AUTO_SEARCH_INTERVAL_HOURS,
  MAX_AUTO_SEARCH_MAX_AGE_DAYS,
  MAX_RELEASE_BLOCKED_WORDS,
  MIN_AUTO_GRAB_SCORE_FLOOR,
  MIN_AUTO_SEARCH_INTERVAL_HOURS,
  MAX_RELEASE_WORD_LENGTH,
  MIN_AUTO_SEARCH_MAX_AGE_DAYS,
} from '@bookorbit/types';
import type { BookRequestImportFormats } from '@bookorbit/types';

import { ReleaseProfilesDto, ReleaseProfileSettingsByMediumDto } from './release-profile.dto';

/**
 * Null clears the default for that medium, which is not the same as omitting it: an omitted
 * medium keeps whatever is stored, so one row can be changed without resending the other two.
 */
class RequestDestinationDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  libraryId!: number | null;

  /** Left null to mean "the library's first folder", which the service resolves and stores. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  folderId!: number | null;
}

/**
 * Spelled out per medium rather than typed as a record: `whitelist` with `forbidNonWhitelisted`
 * needs an exact field list, and a record would take any key at all.
 */
class RequestDestinationDefaultsDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => RequestDestinationDto)
  ebook?: RequestDestinationDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => RequestDestinationDto)
  audiobook?: RequestDestinationDto;
}

/**
 * Every field is optional so one knob can be moved without resending the rest. The service
 * validates the same bounds again, because a value can also arrive from a hand-edited settings
 * row that never passed through this pipe.
 */
export class UpdateAutomationSettingsDto {
  @IsOptional()
  @IsBoolean()
  autoGrabEnabled?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(MIN_AUTO_GRAB_SCORE_FLOOR)
  @Max(100)
  autoGrabMinScore?: number;

  @IsOptional()
  @IsBoolean()
  autoRetryEnabled?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_AUTO_GRAB_ATTEMPTS_LIMIT)
  maxAutoGrabAttempts?: number;

  @IsOptional()
  @IsBoolean()
  autoSearchEnabled?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(MIN_AUTO_SEARCH_INTERVAL_HOURS)
  @Max(MAX_AUTO_SEARCH_INTERVAL_HOURS)
  autoSearchIntervalHours?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(MIN_AUTO_SEARCH_MAX_AGE_DAYS)
  @Max(MAX_AUTO_SEARCH_MAX_AGE_DAYS)
  autoSearchMaxAgeDays?: number;

  @IsOptional()
  @IsBoolean()
  verificationEnabled?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  verificationThreshold?: number;

  @IsOptional()
  @IsIn(BOOK_REQUEST_IMPORT_FORMATS)
  importFormats?: BookRequestImportFormats;

  @IsOptional()
  @ValidateNested()
  @Type(() => RequestDestinationDefaultsDto)
  destinations?: RequestDestinationDefaultsDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => ReleaseProfilesDto)
  profiles?: ReleaseProfilesDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => ReleaseProfileSettingsByMediumDto)
  profileSettings?: ReleaseProfileSettingsByMediumDto;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_RELEASE_BLOCKED_WORDS)
  @IsString({ each: true })
  @MaxLength(MAX_RELEASE_WORD_LENGTH, { each: true })
  blockedWords?: string[];
}
