import { EMPTY_CONTENT_FILTER_RULES, Permission } from '@bookorbit/types';

import { FORBIDDEN_PERMISSION_KEY } from '../../common/decorators/forbid-permission.decorator';
import { PERMISSION_KEY } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { PushController } from './push.controller';

describe('PushController', () => {
  const user: RequestUser = {
    id: 42,
    username: 'reader',
    name: 'Reader',
    email: null,
    active: true,
    isSuperuser: false,
    isDefaultPassword: false,
    tokenVersion: 1,
    settings: {},
    avatarUrl: null,
    provisioningMethod: 'local',
    permissions: [Permission.NotificationAccess],
    contentFilters: EMPTY_CONTENT_FILTER_RULES,
  };
  let service: Record<'getPublicKey' | 'subscribe' | 'unsubscribe' | 'sendTest', ReturnType<typeof vi.fn>>;
  let controller: PushController;

  beforeEach(() => {
    service = {
      getPublicKey: vi.fn().mockResolvedValue('BPublic'),
      subscribe: vi.fn().mockResolvedValue(undefined),
      unsubscribe: vi.fn().mockResolvedValue(undefined),
      sendTest: vi.fn().mockResolvedValue({ devices: 1, sent: 1, failed: 0, expired: 0 }),
    };
    controller = new PushController(service as never);
  });

  it('requires notification access on every route', () => {
    expect(Reflect.getMetadata(PERMISSION_KEY, PushController)).toBe(Permission.NotificationAccess);
  });

  it('blocks demo-restricted accounts', () => {
    expect(Reflect.getMetadata(FORBIDDEN_PERMISSION_KEY, PushController)).toEqual({
      permission: Permission.DemoRestricted,
      message: 'Demo-restricted account cannot use push notifications',
    });
  });

  it('serves only the public VAPID key', async () => {
    expect(await controller.getVapidPublicKey()).toEqual({ publicKey: 'BPublic' });
  });

  it('acts on the signed-in user only', async () => {
    const dto = { endpoint: 'https://web.push.apple.com/x', keys: { p256dh: 'BKey', auth: 'a' } };
    await controller.subscribe(user, dto, 'Safari');
    await controller.unsubscribe(user, { endpoint: dto.endpoint });
    await controller.sendTest(user, { title: 'Essai' });

    expect(service.subscribe).toHaveBeenCalledWith(42, dto, 'Safari');
    expect(service.unsubscribe).toHaveBeenCalledWith(42, dto.endpoint);
    expect(service.sendTest).toHaveBeenCalledWith(42, { title: 'Essai' });
  });

  it('stores no user agent when the header is missing', async () => {
    const dto = { endpoint: 'https://web.push.apple.com/x', keys: { p256dh: 'BKey', auth: 'a' } };
    await controller.subscribe(user, dto, undefined);
    expect(service.subscribe).toHaveBeenCalledWith(42, dto, null);
  });
});
