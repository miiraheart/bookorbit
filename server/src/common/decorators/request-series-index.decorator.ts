import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsOptional, ValidateBy } from 'class-validator';
import { seriesIndexAsNumber } from '@bookorbit/types';

/**
 * A requested series position, a number on the wire as it always was, now with its fraction (3.5).
 * A numeric string ("3.5", "02") is read as that number; a range or anything negative is refused.
 */
export function RequestSeriesIndex(): PropertyDecorator {
  return applyDecorators(
    IsOptional(),
    Transform(({ value }: { value: unknown }) => seriesIndexAsNumber(value) ?? value),
    ValidateBy({
      name: 'isSeriesPosition',
      validator: {
        validate: (value: unknown) => typeof value === 'number' && seriesIndexAsNumber(value) !== null,
        defaultMessage: () => 'seriesIndex must be a series position such as 3 or 3.5',
      },
    }),
  );
}
