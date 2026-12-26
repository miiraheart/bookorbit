import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import { CustomIconController } from './custom-icon.controller';

describe('CustomIconController.serveSvg', () => {
  const service = { getFileInfo: vi.fn() };
  const controller = new CustomIconController(service as never);
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'custom-icon-'));
    const filePath = join(directory, 'icon.svg');
    await writeFile(filePath, '<svg/>');
    service.getFileInfo.mockResolvedValue({ filePath, icon: { fileHash: 'abc' } });
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it.each([
    ['a full answer', undefined, 0],
    ['an unchanged answer', '"abc"', 304],
  ])('isolates the picture from the app on %s', async (_case, ifNoneMatch, status) => {
    const reply = { header: vi.fn(), status: vi.fn().mockReturnThis(), send: vi.fn() };

    await controller.serveSvg('icon', 'abc', { headers: { 'if-none-match': ifNoneMatch } }, reply as never);

    expect(reply.header).toHaveBeenCalledWith('Content-Security-Policy', "default-src 'none'; sandbox");
    expect(reply.header).toHaveBeenCalledWith('X-Content-Type-Options', 'nosniff');
    if (status) expect(reply.status).toHaveBeenCalledWith(status);
    else expect(reply.header).toHaveBeenCalledWith('Content-Type', 'image/svg+xml; charset=utf-8');
    const body: unknown = reply.send.mock.calls[0][0];
    if (body) await (body as { toArray(): Promise<unknown> }).toArray();
  });
});
