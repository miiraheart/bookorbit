import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { SERIES_VOLUME_KINDS } from '@bookorbit/types';
import type { AddSeriesVolumePayload, SeriesVolumeKind, UpdateSeriesCatalogPayload, UpdateSeriesVolumePayload } from '@bookorbit/types';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class UpdateSeriesCatalogDto implements UpdateSeriesCatalogPayload {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  hardcoverSeriesId?: number | null;

  @IsOptional()
  @IsBoolean()
  isCompleted?: boolean | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10000)
  totalOverride?: number | null;
}

export class UpdateSeriesVolumeDto implements UpdateSeriesVolumePayload {
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000)
  position?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  label?: string | null;

  @IsOptional()
  @IsIn(SERIES_VOLUME_KINDS)
  kind?: SeriesVolumeKind;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  coversFrom?: number | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  coversTo?: number | null;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  title?: string;

  @IsOptional()
  @IsBoolean()
  hidden?: boolean;

  @IsOptional()
  @Matches(DATE)
  releaseDate?: string | null;
}

export class AddSeriesVolumeDto implements AddSeriesVolumePayload {
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  title!: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000)
  position!: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  label?: string | null;

  @IsIn(SERIES_VOLUME_KINDS)
  kind!: SeriesVolumeKind;

  @IsOptional()
  @Matches(DATE)
  releaseDate?: string | null;
}

export class LinkVolumeBookDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  bookId!: number;
}

export class MarkVolumesReadDto {
  @IsArray()
  @ArrayMaxSize(500)
  @IsInt({ each: true })
  volumeIds!: number[];

  @IsBoolean()
  read!: boolean;
}

export class ReadingOrderDto {
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name!: string;

  @IsArray()
  @ArrayMaxSize(1000)
  @IsInt({ each: true })
  volumeIds!: number[];
}

export class UpdateReadingOrderDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsInt({ each: true })
  volumeIds?: number[];
}

export class TimelineQueryDto {
  @IsOptional()
  @IsString()
  @Matches(/^(series|publication|custom:\d+)$/)
  order?: string;
}

export class ReadBackfillDto {
  @IsBoolean()
  dryRun!: boolean;

  /** Her tap on the confirm under the preview: applying needs it. */
  @IsOptional()
  @IsBoolean()
  confirmed?: boolean;
}

export class MatchQueueQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  seriesId?: number;
}

export class SeriesSettingsDto {
  @IsInt()
  @Min(7)
  @Max(3650)
  stalledDays!: number;

  @IsBoolean()
  digestEnabled!: boolean;

  @IsInt()
  @Min(0)
  @Max(6)
  digestDay!: number;

  @IsInt()
  @Min(0)
  @Max(23)
  digestHour!: number;

  @IsOptional()
  @IsBoolean()
  readSync?: boolean;
}
