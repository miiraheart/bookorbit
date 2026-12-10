import { IsIn, IsOptional } from 'class-validator';
import type { DiscoverLanguageFilter } from '@bookorbit/types';

export const DISCOVER_LANGUAGE_FILTERS: readonly DiscoverLanguageFilter[] = ['all', 'en', 'fr'];

export class DiscoverTabQueryDto {
  @IsOptional()
  @IsIn(DISCOVER_LANGUAGE_FILTERS)
  lang?: DiscoverLanguageFilter;
}
