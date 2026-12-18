import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsInt, IsOptional, IsString, Matches, MaxLength, Min, ValidateNested } from 'class-validator';

import { SERIES_INDEX_MAX_LENGTH, SERIES_INDEX_PATTERN, SERIES_UNNUMBERED_LIMIT } from '@bookorbit/types';

export class SeriesIndexSuggestionsQueryDto {
  @Type(() => Number) @IsInt() @Min(1) bookId!: number;
}

/** `GET /series/:seriesId/unnumbered`: where the page starts, in steps of `SERIES_UNNUMBERED_LIMIT`. */
export class SeriesUnnumberedQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) offset?: number;
}

export class SeriesIndexItemDto {
  @IsInt() @Min(1) bookId!: number;
  @IsString() @MaxLength(SERIES_INDEX_MAX_LENGTH) @Matches(SERIES_INDEX_PATTERN) seriesIndex!: string;
}

export class SetSeriesIndexesDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(SERIES_UNNUMBERED_LIMIT)
  @ValidateNested({ each: true })
  @Type(() => SeriesIndexItemDto)
  items!: SeriesIndexItemDto[];
}
