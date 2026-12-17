import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class ResetSettingsQueryDto {
  /** When the reader reset the settings, in ms; without it the reset is placed at arrival. */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  @IsOptional()
  changedAt?: number;
}
