import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  MAX_RELEASE_CONDITION_VALUES,
  MAX_RELEASE_PATIENCE_DAYS,
  MAX_RELEASE_TIER_NAME_LENGTH,
  MAX_RELEASE_TIERS,
  MAX_RELEASE_WORD_LENGTH,
  RELEASE_ALERT_MODES,
  RELEASE_FOUND_ACTIONS,
  RELEASE_LOWER_RANK_ACTIONS,
  RELEASE_PRODUCTION_WISHES,
} from '@bookorbit/types';
import type { ReleaseAlertMode, ReleaseFileLayout, ReleaseFoundAction, ReleaseLowerRankAction, ReleaseProductionWish } from '@bookorbit/types';

/**
 * One tier's conditions. Every field is optional, and an omitted one constrains nothing, so an
 * empty object is a tier that matches everything - which is exactly what a catch-all bottom tier
 * is for.
 */
class ReleaseTierConditionsDto {
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  formats?: string[];

  @IsOptional()
  @IsIn(['single', 'multi'])
  fileLayout?: ReleaseFileLayout;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  minBitrateKbps?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  channels?: number;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  languages?: string[];

  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  indexerIds?: number[];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  minSeeders?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  maxSizeBytes?: number;

  @IsOptional()
  @IsBoolean()
  freeleechOnly?: boolean;

  @IsOptional()
  @IsBoolean()
  excludeVipOnly?: boolean;

  @IsOptional()
  @IsIn(RELEASE_PRODUCTION_WISHES)
  production?: ReleaseProductionWish;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_RELEASE_CONDITION_VALUES)
  @IsString({ each: true })
  @MaxLength(MAX_RELEASE_WORD_LENGTH, { each: true })
  narrators?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_RELEASE_CONDITION_VALUES)
  @IsString({ each: true })
  @MaxLength(MAX_RELEASE_WORD_LENGTH, { each: true })
  excludeNarrators?: string[];

  @IsOptional()
  @IsBoolean()
  unabridgedOnly?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_RELEASE_CONDITION_VALUES)
  @IsString({ each: true })
  @MaxLength(MAX_RELEASE_WORD_LENGTH, { each: true })
  publishers?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_RELEASE_CONDITION_VALUES)
  @IsString({ each: true })
  @MaxLength(MAX_RELEASE_WORD_LENGTH, { each: true })
  mustContain?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_RELEASE_CONDITION_VALUES)
  @IsString({ each: true })
  @MaxLength(MAX_RELEASE_WORD_LENGTH, { each: true })
  mustNotContain?: string[];
}

class ReleaseTierDto {
  /** Stable across reorders. The service refuses a duplicate, which a reorder cannot answer for. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  id!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_RELEASE_TIER_NAME_LENGTH)
  name!: string;

  /**
   * Defaulted rather than optional: a tier that states no conditions matches everything, which is
   * a legitimate catch-all bottom tier, and the initializer lets a caller omit the key entirely
   * without the field becoming undefined downstream.
   */
  @IsOptional()
  @ValidateNested()
  @Type(() => ReleaseTierConditionsDto)
  conditions: ReleaseTierConditionsDto = {};
}

/** Spelled out per medium for the same reason the destinations are: a record would take any key. */
export class ReleaseProfilesDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_RELEASE_TIERS)
  @ValidateNested({ each: true })
  @Type(() => ReleaseTierDto)
  ebook?: ReleaseTierDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_RELEASE_TIERS)
  @ValidateNested({ each: true })
  @Type(() => ReleaseTierDto)
  audiobook?: ReleaseTierDto[];
}

/** A watch's use of one profile. Ranks are checked against the tier count by the service. */
class ReleaseProfileSettingsDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_RELEASE_TIERS)
  cutoffRank!: number;

  @IsIn(RELEASE_ALERT_MODES)
  alertMode!: ReleaseAlertMode;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_RELEASE_TIERS)
  alertMinRank!: number;

  @IsIn(RELEASE_LOWER_RANK_ACTIONS)
  lowerRank!: ReleaseLowerRankAction;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_RELEASE_PATIENCE_DAYS)
  patienceDays!: number | null;

  @IsIn(RELEASE_FOUND_ACTIONS)
  foundAction!: ReleaseFoundAction;
}

export class ReleaseProfileSettingsByMediumDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => ReleaseProfileSettingsDto)
  ebook?: ReleaseProfileSettingsDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => ReleaseProfileSettingsDto)
  audiobook?: ReleaseProfileSettingsDto;
}
