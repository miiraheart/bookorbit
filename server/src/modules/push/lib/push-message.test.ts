import { buildPushMessage, isAllowedPushEndpoint, pushEndpointHost, toSameOriginPath } from './push-message';

describe('isAllowedPushEndpoint', () => {
  it.each([
    'https://web.push.apple.com/QGx0abc',
    'https://fcm.googleapis.com/fcm/send/abc:def',
    'https://fcm.googleapis.com/wp/abc',
    'https://android.googleapis.com/gcm/send/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://wns2-par02p.notify.windows.com/w/?token=abc',
  ])('accepts the real push service %s', (endpoint) => {
    expect(isAllowedPushEndpoint(endpoint)).toBe(true);
  });

  it.each([
    ['plain http', 'http://fcm.googleapis.com/fcm/send/abc'],
    ['an arbitrary host', 'https://evil.example/fcm/send/abc'],
    ['a look-alike suffix', 'https://fcm.googleapis.com.evil.example/x'],
    ['a host that only ends with the same letters', 'https://notfcm.googleapis.com/x'],
    ['an explicit port', 'https://fcm.googleapis.com:8443/x'],
    ['credentials in the url', 'https://user:pass@fcm.googleapis.com/x'],
    ['an internal address', 'https://127.0.0.1/x'],
    ['garbage', 'not a url'],
  ])('rejects %s', (_label, endpoint) => {
    expect(isAllowedPushEndpoint(endpoint)).toBe(false);
  });
});

describe('toSameOriginPath', () => {
  it.each([
    ['/book/42', '/book/42'],
    ['/requests?tab=all', '/requests?tab=all'],
    ['/jobs/activity?view=failed&type=bulk-run', '/jobs/activity?view=failed&type=bulk-run'],
    ['  /library/1  ', '/library/1'],
    ['/book/1#files', '/book/1#files'],
  ])('keeps the app path %s', (input, expected) => {
    expect(toSameOriginPath(input)).toBe(expected);
  });

  it.each([
    ['protocol-relative', '//evil.example/x'],
    ['backslash trick', '/\\evil.example/x'],
    ['tab inside the slashes', '/\t/evil.example/x'],
    ['absolute url', 'https://evil.example/x'],
    ['script url', 'javascript:alert(1)'],
    ['relative without slash', 'book/1'],
    ['empty', ''],
    ['null', null],
    ['undefined', undefined],
  ])('falls back to the root for %s', (_label, input) => {
    expect(toSameOriginPath(input)).toBe('/');
  });
});

describe('buildPushMessage', () => {
  it('clips long text so the encrypted payload stays under the push size limit', () => {
    const message = buildPushMessage({ title: 't'.repeat(500), body: 'b'.repeat(5000), actionUrl: '/book/1', tag: 'notification-1' });

    expect(message.title).toHaveLength(120);
    expect(message.body).toHaveLength(600);
    expect(Buffer.byteLength(JSON.stringify(message))).toBeLessThan(3000);
    expect(message).toMatchObject({ url: '/book/1', tag: 'notification-1' });
  });

  it('uses an empty body when the notification has no message', () => {
    expect(buildPushMessage({ title: 'Done', body: null, tag: 'x' })).toEqual({ title: 'Done', body: '', url: '/', tag: 'x' });
  });
});

describe('pushEndpointHost', () => {
  it('returns only the host, never the capability path', () => {
    expect(pushEndpointHost('https://fcm.googleapis.com/fcm/send/secret-token')).toBe('fcm.googleapis.com');
    expect(pushEndpointHost('nope')).toBe('invalid');
  });
});
