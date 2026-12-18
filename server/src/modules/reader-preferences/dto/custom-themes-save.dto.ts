import { IsArray, IsObject, IsOptional, IsString } from 'class-validator';

/** One save of the custom page colours, keyed by theme id; each theme is checked in the service. */
export class CustomThemesSaveDto {
  @IsObject()
  @IsOptional()
  set?: Record<string, unknown>;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  unset?: string[];

  /** When each theme in `set` and `unset` was changed, in ms: one for every theme, or none. */
  @IsObject()
  @IsOptional()
  times?: Record<string, unknown>;

  /** Themes added on a device, saved only when no theme with that id exists yet. */
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  createOnly?: string[];
}
