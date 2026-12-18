import { IsString, Matches, MaxLength, ValidateIf } from 'class-validator';
import { SERIES_INDEX_MAX_LENGTH, SERIES_INDEX_PATTERN, SERIES_READ_FIRST, type SetSeriesReadingOrderPayload } from '@bookorbit/types';

export class SetSeriesReadingOrderDto implements SetSeriesReadingOrderPayload {
  @IsString()
  @MaxLength(SERIES_INDEX_MAX_LENGTH)
  @Matches(SERIES_INDEX_PATTERN)
  position!: string;

  /** A position to read the book after, "first", or null to put it back in series order. */
  @ValidateIf((dto: SetSeriesReadingOrderDto) => dto.readAfter !== null && dto.readAfter !== SERIES_READ_FIRST)
  @IsString()
  @MaxLength(SERIES_INDEX_MAX_LENGTH)
  @Matches(SERIES_INDEX_PATTERN)
  readAfter!: string | null;
}
