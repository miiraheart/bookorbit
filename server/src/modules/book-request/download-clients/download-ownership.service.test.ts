import type { DownloadClientAdapter, ResolvedClientConfig } from './download-client-adapter';
import { DownloadOwnershipService } from './download-ownership.service';

const KEY = 'c9e15763f722f23e98a29decdfae341b98d53056';
const config = { id: 4 } as ResolvedClientConfig;

function setup(record: { addedMark: string | null } | null, held: { addedMark?: string } | null) {
  const items = {
    find: vi.fn().mockResolvedValue(record ? [{ downloadClientId: 4, clientKey: KEY, ...record }] : []),
    record: vi.fn().mockResolvedValue(undefined),
    fillMark: vi.fn().mockResolvedValue(undefined),
    forget: vi.fn().mockResolvedValue(undefined),
    forgetUnmarked: vi.fn().mockResolvedValue(undefined),
  };
  const status = vi.fn().mockResolvedValue(held ? [{ clientKey: KEY, ...held }] : []);
  return { service: new DownloadOwnershipService(items as never), items, status, adapter: { status } as unknown as DownloadClientAdapter };
}

describe('DownloadOwnershipService', () => {
  it.each([
    ['owned', 'the marks agree', { addedMark: '100' }, { addedMark: '100' }],
    ['owned', 'the client has no mark to compare', { addedMark: null }, {}],
    ['unproven', 'the torrent was added again by something else', { addedMark: '100' }, { addedMark: '200' }],
    ['unproven', 'the client stops reporting a mark it had', { addedMark: '100' }, {}],
    ['unproven', 'nothing is on record', null, { addedMark: '100' }],
    ['absent', 'the client no longer holds it', { addedMark: '100' }, null],
  ] as const)('answers %s when %s', async (claim, _case, record, held) => {
    const { service, adapter, items } = setup(record, held);

    await expect(service.claim(adapter, config, KEY.toUpperCase())).resolves.toBe(claim);
    expect(items.forgetUnmarked).toHaveBeenCalledTimes(claim === 'absent' ? 1 : 0);
    expect(items.forget).not.toHaveBeenCalled();
  });

  it('records the mark the client gave the torrent', async () => {
    const { service, adapter, items } = setup(null, { addedMark: '100' });

    await service.recordAdded(adapter, config, KEY.toUpperCase());
    expect(items.record).toHaveBeenCalledWith(4, KEY, '100');
  });

  it('keeps the grab going when the record cannot be written', async () => {
    const { service, adapter, items } = setup(null, null);
    items.record.mockRejectedValue(new Error('database is down'));

    await expect(service.recordAdded(adapter, config, KEY)).resolves.toBeUndefined();
    expect(items.record).toHaveBeenCalledWith(4, KEY, null);
  });
});
