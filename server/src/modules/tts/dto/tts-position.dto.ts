import type { SaveTtsPositionRequest } from '@bookorbit/types';
import { IsInt, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class SaveTtsPositionDto implements SaveTtsPositionRequest {
  @IsString()
  @IsNotEmpty()
  cfi!: string;

  @IsOptional()
  @IsInt()
  chapterIndex!: number | null;
}
