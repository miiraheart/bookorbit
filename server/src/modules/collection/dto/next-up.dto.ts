import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsIn, IsInt, IsOptional, Min } from 'class-validator';

import { NEXT_UP_POSITIONS, type NextUpPosition } from '@bookorbit/types';
import { BulkSelectionDto } from '../../../common/dto/bulk-selection.dto';
import { NEXT_UP_MAX_ENTRIES } from '../next-up.repository';

export class NextUpAddDto extends BulkSelectionDto {
  @IsOptional()
  @IsIn(NEXT_UP_POSITIONS)
  position?: NextUpPosition;
}

export class NextUpBookIdsDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(NEXT_UP_MAX_ENTRIES)
  @IsInt({ each: true })
  @Min(1, { each: true })
  bookIds!: number[];
}
