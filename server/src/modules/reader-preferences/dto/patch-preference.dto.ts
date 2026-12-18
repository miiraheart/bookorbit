import { IsArray, IsObject, IsOptional, IsString } from 'class-validator';

export class PatchPreferenceDto {
  @IsObject()
  @IsOptional()
  set?: Record<string, unknown>;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  unset?: string[];

  /** When each key of `set` and `unset` was changed, in ms: one for every key, or none (an older client). */
  @IsObject()
  @IsOptional()
  times?: Record<string, unknown>;
}
