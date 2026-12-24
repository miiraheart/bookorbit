import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';

export class SeriesCatalogPageQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) page?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) size?: number;

  /** Box sets, other editions and unnumbered records too. */
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  all?: boolean;
}
