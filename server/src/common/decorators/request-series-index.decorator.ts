import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { parseSeriesIndex, SERIES_INDEX_MAX_LENGTH, SERIES_INDEX_PATTERN } from '@bookorbit/types';

/**
 * A requested series position, stored as written ("3.5", "02"), like a book's own. Callers built
 * before fractions were kept still send a number, which is read as that position.
 */
export function RequestSeriesIndex(): PropertyDecorator {
  return applyDecorators(
    IsOptional(),
    Transform(({ value }: { value: unknown }) => (typeof value === 'number' ? (parseSeriesIndex(value) ?? value) : value)),
    IsString(),
    MaxLength(SERIES_INDEX_MAX_LENGTH),
    Matches(SERIES_INDEX_PATTERN),
  );
}
