import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUrl, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { BULK_REQUEST_ACTIONS, MAX_BULK_REQUEST_ITEMS } from '@bookorbit/types';
import type { BulkRequestAction, BulkRequestDestination, BulkRequestItemPayload, CreateBulkRequestPayload, SeriesIndex } from '@bookorbit/types';

import { RequestSeriesIndex } from '../../../common/decorators/request-series-index.decorator';

export class BulkRequestDestinationDto implements BulkRequestDestination {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  targetLibraryId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  targetFolderId?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(20, { each: true })
  preferredFormats?: string[];
}

export class BulkRequestDestinationsDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => BulkRequestDestinationDto)
  ebook?: BulkRequestDestinationDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => BulkRequestDestinationDto)
  audiobook?: BulkRequestDestinationDto;
}

/** One book, with the same limits a single request has. Never `requestAnyway`: the library check always runs. */
export class BulkRequestItemDto implements BulkRequestItemPayload {
  @IsString()
  @MaxLength(100)
  key!: string;

  @IsString()
  @MaxLength(500)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  subtitle?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(255, { each: true })
  authors?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  seriesName?: string;

  @RequestSeriesIndex()
  seriesIndex?: SeriesIndex;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  isbn10?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  isbn13?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(9999)
  publishedYear?: number;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  language?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true, require_tld: false }, { message: 'coverUrl must be an http or https address' })
  coverUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  providerKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  providerId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  targetBookId?: number;

  @IsOptional()
  @ValidateNested()
  @Type(() => BulkRequestDestinationsDto)
  destinations?: BulkRequestDestinationsDto;
}

export class CreateBulkRequestDto implements CreateBulkRequestPayload {
  @IsIn(BULK_REQUEST_ACTIONS)
  action!: BulkRequestAction;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_BULK_REQUEST_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => BulkRequestItemDto)
  items!: BulkRequestItemDto[];
}
