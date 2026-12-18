import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsOptional, ValidateBy } from 'class-validator';
import { isValidSeriesIndex, parseSeriesIndex } from '@bookorbit/types';

/**
 * A requested series position, kept as the label it was sent as ("3.5", "3.10", "02"), since "3.10"
 * and "3.1" are different books. A number from an older caller is read as that position. A range or
 * anything negative is refused. Responses give the position back as a number.
 */
export function RequestSeriesIndex(): PropertyDecorator {
  return applyDecorators(
    IsOptional(),
    Transform(({ value }: { value: unknown }) => parseSeriesIndex(value) ?? value),
    ValidateBy({
      name: 'isSeriesPosition',
      validator: {
        validate: (value: unknown) => typeof value === 'string' && isValidSeriesIndex(value),
        defaultMessage: () => 'seriesIndex must be a series position such as 3, 3.5 or "3.10"',
      },
    }),
  );
}
