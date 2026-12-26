import { MetadataProviderIconController } from './metadata-provider-icon.controller';

describe('MetadataProviderIconController', () => {
  const providers = { findIcon: vi.fn().mockResolvedValue({ hash: 'abc', contentType: 'image/svg+xml', data: Buffer.from('<svg/>') }) };
  const controller = new MetadataProviderIconController(providers as never);

  it.each([
    ['a full answer', undefined],
    ['an unchanged answer', '"abc"'],
  ])('isolates the picture from the app on %s', async (_case, ifNoneMatch) => {
    const reply = { header: vi.fn(), status: vi.fn().mockReturnThis(), send: vi.fn() };

    await controller.icon('example', 'abc', { headers: { 'if-none-match': ifNoneMatch } }, reply as never);

    expect(reply.header).toHaveBeenCalledWith('Content-Security-Policy', "default-src 'none'; sandbox");
    expect(reply.header).toHaveBeenCalledWith('X-Content-Type-Options', 'nosniff');
    expect(reply.status).toHaveBeenCalledTimes(ifNoneMatch ? 1 : 0);
  });
});
