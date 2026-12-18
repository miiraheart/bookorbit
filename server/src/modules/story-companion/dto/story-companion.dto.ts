import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import {
  COMPANION_ENTITY_SORTS,
  COMPANION_POSITION_MODES,
  STORY_GUIDE_ENTITY_KINDS,
  type CompanionEntitySort,
  type CompanionPositionMode,
  type CompanionPositionRequest,
  type StoryGuideEntityKind,
} from '@bookorbit/types';

const MAX_ID = 2_147_483_647;
const MAX_SECTION = 32_767;

export class CompanionFileQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_ID)
  fileId?: number;
}

export class CompanionEntitiesQueryDto extends CompanionFileQueryDto {
  @IsOptional()
  @IsIn(STORY_GUIDE_ENTITY_KINDS)
  kind?: StoryGuideEntityKind;

  @IsOptional()
  @IsIn(COMPANION_ENTITY_SORTS)
  sort?: CompanionEntitySort;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  cursor?: string;
}

export class CompanionPositionDto implements CompanionPositionRequest {
  @IsIn(COMPANION_POSITION_MODES)
  mode!: CompanionPositionMode;

  @ValidateIf((dto: CompanionPositionDto) => dto.mode !== 'whole' && dto.mode !== 'clear')
  @IsInt()
  @Min(0)
  @Max(MAX_SECTION)
  s?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_ID)
  fileId?: number;
}
