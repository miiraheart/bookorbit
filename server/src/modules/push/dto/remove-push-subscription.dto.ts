import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import type { RemovePushSubscriptionRequest } from '@bookorbit/types';

export class RemovePushSubscriptionDto implements RemovePushSubscriptionRequest {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  endpoint!: string;
}
