import 'reflect-metadata';

import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { RemovePushSubscriptionDto } from './remove-push-subscription.dto';
import { SavePushSubscriptionDto } from './save-push-subscription.dto';
import { SendTestPushDto } from './send-test-push.dto';

const WHITELIST = { whitelist: true, forbidNonWhitelisted: true };

async function errorsOf<T extends object>(cls: new () => T, body: unknown) {
  return validate(plainToInstance(cls, body) as object, WHITELIST);
}

describe('SavePushSubscriptionDto', () => {
  const valid = {
    endpoint: 'https://web.push.apple.com/QGx0abc',
    keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg==' },
  };

  it('accepts what PushSubscription.toJSON() produces, expirationTime included', async () => {
    expect(await errorsOf(SavePushSubscriptionDto, { ...valid, expirationTime: null })).toEqual([]);
    expect(await errorsOf(SavePushSubscriptionDto, { ...valid, expirationTime: 1767225600000 })).toEqual([]);
    expect(await errorsOf(SavePushSubscriptionDto, valid)).toEqual([]);
  });

  it.each([
    ['an http endpoint', { ...valid, endpoint: 'http://web.push.apple.com/x' }],
    ['a missing endpoint', { keys: valid.keys }],
    ['an over-long endpoint', { ...valid, endpoint: `https://web.push.apple.com/${'a'.repeat(2048)}` }],
    ['missing keys', { endpoint: valid.endpoint }],
    ['keys that are not base64url', { ...valid, keys: { p256dh: 'not base64!', auth: 'x' } }],
    ['an empty auth key', { ...valid, keys: { p256dh: 'BKey', auth: '' } }],
    ['an unknown field', { ...valid, userId: 5 }],
    ['an unknown key field', { ...valid, keys: { ...valid.keys, extra: 'x' } }],
  ])('rejects %s', async (_label, body) => {
    expect((await errorsOf(SavePushSubscriptionDto, body)).length).toBeGreaterThan(0);
  });
});

describe('RemovePushSubscriptionDto', () => {
  it('needs a bounded, non-empty endpoint', async () => {
    expect(await errorsOf(RemovePushSubscriptionDto, { endpoint: 'https://web.push.apple.com/x' })).toEqual([]);
    expect((await errorsOf(RemovePushSubscriptionDto, { endpoint: '' })).length).toBeGreaterThan(0);
    expect((await errorsOf(RemovePushSubscriptionDto, { endpoint: 'x'.repeat(2049) })).length).toBeGreaterThan(0);
    expect((await errorsOf(RemovePushSubscriptionDto, {})).length).toBeGreaterThan(0);
  });
});

describe('SendTestPushDto', () => {
  it('takes optional short text only', async () => {
    expect(await errorsOf(SendTestPushDto, {})).toEqual([]);
    expect(await errorsOf(SendTestPushDto, { title: 'Essai', body: 'Ça marche' })).toEqual([]);
    expect((await errorsOf(SendTestPushDto, { title: 't'.repeat(121) })).length).toBeGreaterThan(0);
    expect((await errorsOf(SendTestPushDto, { body: 'b'.repeat(301) })).length).toBeGreaterThan(0);
    expect((await errorsOf(SendTestPushDto, { userId: 2 })).length).toBeGreaterThan(0);
  });
});
