import { IsArray, IsIn, IsOptional, IsString } from 'class-validator';
import { DISCOVER_GRID_SORTS, type DiscoverGridSort, type DiscoverLanguageFilter } from '@bookorbit/types';

export const DISCOVER_LANGUAGE_FILTERS: readonly DiscoverLanguageFilter[] = ['all', 'en', 'fr'];

export class DiscoverTabQueryDto {
  @IsOptional()
  @IsIn(DISCOVER_LANGUAGE_FILTERS)
  lang?: DiscoverLanguageFilter;
}

export class DiscoverGridQueryDto extends DiscoverTabQueryDto {
  @IsOptional()
  @IsString()
  tab?: string;

  @IsOptional()
  @IsIn(DISCOVER_GRID_SORTS)
  sort?: DiscoverGridSort;
}

export class DiscoverPreferencesDto {
  @IsArray()
  @IsString({ each: true })
  order!: string[];

  @IsArray()
  @IsString({ each: true })
  hidden!: string[];
}
