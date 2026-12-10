import { IsOptional, IsString, MaxLength } from 'class-validator';
import type { SendTestPushRequest } from '@bookorbit/types';

export class SendTestPushDto implements SendTestPushRequest {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  body?: string;
}
