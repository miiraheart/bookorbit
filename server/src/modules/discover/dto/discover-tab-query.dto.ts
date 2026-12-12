import { IsArray, IsIn, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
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

/** Any part may be left out to keep what is stored; hidden entries are checked by the service. */
export class DiscoverPreferencesDto {
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  order?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  hidden?: string[];

  @IsOptional()
  @IsArray()
  hiddenBooks?: unknown[];

  @IsOptional()
  @IsArray()
  hiddenAuthors?: unknown[];

  @IsOptional()
  @IsArray()
  hiddenLists?: unknown[];

  @IsOptional()
  @IsObject()
  levels?: Record<string, unknown>;
}

/** Every source in order and the ones turned off; the service checks the keys. */
export class DiscoverSourcesDto {
  @IsArray()
  @IsString({ each: true })
  order!: string[];

  @IsArray()
  @IsString({ each: true })
  disabled!: string[];

  @IsOptional()
  @IsString()
  googleBooksKey?: string;

  @IsOptional()
  @IsObject()
  proxies?: Record<string, string>;
}

export class DiscoverCoverQueryDto {
  @IsString()
  @MaxLength(2048)
  u!: string;
}
