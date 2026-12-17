import { IsObject, IsOptional } from 'class-validator';

export class PatchDefaultDto {
  @IsObject()
  @IsOptional()
  set?: Record<string, unknown>;

  /** When each key of `set` was changed, in ms: one for every key, or none (an older client). */
  @IsObject()
  @IsOptional()
  times?: Record<string, unknown>;
}
