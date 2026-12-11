import { Body, Controller, Delete, Get, Headers, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Permission } from '@bookorbit/types';
import type { PushDeliveryResult, PushVapidPublicKeyResponse } from '@bookorbit/types';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ForbidPermission } from '../../common/decorators/forbid-permission.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { RemovePushSubscriptionDto } from './dto/remove-push-subscription.dto';
import { SavePushSubscriptionDto } from './dto/save-push-subscription.dto';
import { SendTestPushDto } from './dto/send-test-push.dto';
import { PushService } from './push.service';

/** Gated like the in-app feed: push is another way of delivering the same notifications. */
@Controller('push')
@RequirePermission(Permission.NotificationAccess)
@ForbidPermission(Permission.DemoRestricted, 'Demo-restricted account cannot use push notifications')
export class PushController {
  constructor(private readonly pushService: PushService) {}

  @Get('vapid-public-key')
  async getVapidPublicKey(): Promise<PushVapidPublicKeyResponse> {
    return { publicKey: await this.pushService.getPublicKey() };
  }

  @Post('subscriptions')
  @HttpCode(HttpStatus.NO_CONTENT)
  async subscribe(@CurrentUser() user: RequestUser, @Body() dto: SavePushSubscriptionDto, @Headers('user-agent') userAgent?: string): Promise<void> {
    await this.pushService.subscribe(user.id, dto, userAgent ?? null);
  }

  @Delete('subscriptions')
  @HttpCode(HttpStatus.NO_CONTENT)
  async unsubscribe(@CurrentUser() user: RequestUser, @Body() dto: RemovePushSubscriptionDto): Promise<void> {
    await this.pushService.unsubscribe(user.id, dto.endpoint);
  }

  @Post('test')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  sendTest(@CurrentUser() user: RequestUser, @Body() dto: SendTestPushDto): Promise<PushDeliveryResult> {
    return this.pushService.sendTest(user.id, dto);
  }
}
