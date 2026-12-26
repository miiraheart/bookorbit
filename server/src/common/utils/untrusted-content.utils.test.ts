import { inertContentType, setUntrustedContentHeaders } from './untrusted-content.utils';

describe('inertContentType', () => {
  it.each([
    'application/xhtml+xml',
    'text/html',
    'text/css',
    'image/svg+xml',
    'image/jpeg',
    'font/woff2',
    'application/vnd.ms-opentype',
    'application/x-dtbncx+xml',
    'application/smil+xml',
    'audio/mpeg',
    'audio/ogg; codecs=opus',
    'audio/mp4; codecs="mp4a.40.2"',
  ])('keeps %s', (type) => {
    expect(inertContentType(type)).toBe(type);
  });

  it.each([
    'text/javascript',
    'application/javascript',
    'application/x-javascript',
    'text/javascript1.5',
    'text/ecmascript',
    'application/x-ecmascript',
    'text/jscript',
    'text/livescript',
    'Text/JavaScript; charset=utf-8',
    ' application/javascript ',
  ])('names %s as plain text', (type) => {
    expect(inertContentType(type)).toBe('text/plain; charset=utf-8');
  });

  it.each(['', 'audio', 'text/css, text/javascript', 'text/css\r\nX-Other: 1', 'image/é', 'text/css; charset'])(
    'names the malformed type %j as unknown bytes',
    (type) => {
      expect(inertContentType(type)).toBe('application/octet-stream');
    },
  );

  it('trims the space around a type', () => {
    expect(inertContentType(' audio/mpeg ')).toBe('audio/mpeg');
  });
});

describe('setUntrustedContentHeaders', () => {
  it('isolates the response from the app', () => {
    const reply = { header: vi.fn() };

    setUntrustedContentHeaders(reply as never);

    expect(reply.header.mock.calls).toEqual([
      ['X-Content-Type-Options', 'nosniff'],
      ['Content-Security-Policy', "default-src 'none'; sandbox"],
    ]);
  });
});
