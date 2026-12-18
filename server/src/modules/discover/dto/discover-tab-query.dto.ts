import { IsArray, IsIn, IsObject, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import {
  DISCOVER_GRID_SORTS,
  DISCOVER_HIDDEN_KINDS,
  type DiscoverGridSort,
  type DiscoverHiddenKind,
  type DiscoverLanguageFilter,
} from '@bookorbit/types';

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

/** Any part may be left out to keep what is stored. Hidden entries have their own routes, one entry at a time. */
export class DiscoverPreferencesDto {
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  order?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  hidden?: string[];
}

export class DiscoverHiddenKindParamDto {
  @IsIn(DISCOVER_HIDDEN_KINDS)
  kind!: DiscoverHiddenKind;
}

/** A book's Goodreads id, an author's name or a list id, and what the settings list shows for it. */
export class DiscoverHiddenEntryDto {
  @IsString()
  @Length(1, 300)
  key!: string;

  @IsString()
  @MaxLength(300)
  label!: string;
}

export class DiscoverHiddenKeyQueryDto {
  @IsString()
  @Length(1, 300)
  key!: string;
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
