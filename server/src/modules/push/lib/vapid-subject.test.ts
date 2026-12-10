import { resolveVapidSubject } from './vapid-subject';

describe('resolveVapidSubject', () => {
  it('defaults to the origin of an https app url', () => {
    expect(resolveVapidSubject(undefined, 'https://books.example.org/library?x=1')).toEqual({ subject: 'https://books.example.org', reason: null });
  });

  it('prefers the explicit setting over the app url', () => {
    expect(resolveVapidSubject('https://push.example.net/', 'https://books.example.org')).toEqual({
      subject: 'https://push.example.net',
      reason: null,
    });
  });

  it('ignores a blank setting', () => {
    expect(resolveVapidSubject('   ', 'https://books.example.org').subject).toBe('https://books.example.org');
  });

  it.each(['mailto:someone@example.org', 'MAILTO:admin@example.org', 'someone@example.org', 'https://user@books.example.org'])(
    'rejects the email-like setting %s',
    (value) => {
      const result = resolveVapidSubject(value, 'https://books.example.org');
      expect(result.subject).toBeNull();
      expect(result.reason).toContain('PUSH_VAPID_SUBJECT looks like an email address');
      expect(result.reason).not.toContain(value);
    },
  );

  it('does not fall back to the app url when the explicit setting is invalid', () => {
    expect(resolveVapidSubject('http://books.example.org', 'https://books.example.org')).toEqual({
      subject: null,
      reason: expect.stringContaining('PUSH_VAPID_SUBJECT is not an https URL'),
    });
  });

  it('disables sending instead of inventing a domain when the app url is plain http', () => {
    expect(resolveVapidSubject(undefined, 'http://192.168.1.20:3000')).toEqual({
      subject: null,
      reason: expect.stringContaining('APP_URL is not an https URL; set PUSH_VAPID_SUBJECT'),
    });
  });

  it.each(['https://localhost:6263', 'https://app.localhost'])('refuses %s, which Apple rejects', (value) => {
    expect(resolveVapidSubject(undefined, value).subject).toBeNull();
  });

  it('refuses a value that is not a URL', () => {
    expect(resolveVapidSubject('books.example.org', 'https://x.example').reason).toBe('PUSH_VAPID_SUBJECT is not a valid URL');
  });
});
