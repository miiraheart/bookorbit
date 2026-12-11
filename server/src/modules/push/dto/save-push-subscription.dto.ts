import { Type } from 'class-transformer';
import { IsDefined, IsNotEmpty, IsNumber, IsOptional, IsString, IsUrl, Matches, MaxLength, ValidateNested } from 'class-validator';
import type { PushSubscriptionKeys, SavePushSubscriptionRequest } from '@bookorbit/types';

const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+=*$/;

export class PushSubscriptionKeysDto implements PushSubscriptionKeys {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  @Matches(BASE64URL_PATTERN)
  p256dh!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  @Matches(BASE64URL_PATTERN)
  auth!: string;
}

export class SavePushSubscriptionDto implements SavePushSubscriptionRequest {
  @IsUrl({ protocols: ['https'], require_protocol: true, require_tld: true })
  @MaxLength(2048)
  endpoint!: string;

  @IsOptional()
  @IsNumber()
  expirationTime?: number | null;

  @IsDefined()
  @ValidateNested()
  @Type(() => PushSubscriptionKeysDto)
  keys!: PushSubscriptionKeysDto;
}
