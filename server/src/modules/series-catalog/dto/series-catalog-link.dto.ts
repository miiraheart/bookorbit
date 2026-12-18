import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Matches, Min, ValidateIf } from 'class-validator';
import type { PickSeriesCatalogLinkPayload } from '@bookorbit/types';

export class PickSeriesCatalogLinkDto implements PickSeriesCatalogLinkPayload {
  /** A candidate's id, or null when the series is not on the provider at all. */
  @ValidateIf((dto: PickSeriesCatalogLinkDto) => dto.providerSeriesId !== null)
  @IsString()
  @Matches(/^[1-9][0-9]{0,9}$/)
  providerSeriesId!: string | null;
}

export class SeriesCatalogReviewQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) after?: number;
}
