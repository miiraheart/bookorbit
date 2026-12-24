import { MetadataProviderKey } from '@bookorbit/types';

import { isBackgroundWork } from '../../common/provider-pace/pace-lane';
import type { BackfillBookRow } from './community-rating-backfill.repository';
import { CommunityRatingBackfillService } from './community-rating-backfill.service';

const BOOK = {
  id: 7,
  title: 'Dune',
  authors: ['Frank Herbert'],
  isbn13: null,
  isbn10: null,
  hasHardcover: false,
  hasGoodreads: true,
} as unknown as BackfillBookRow;

function setup() {
  const lanes: boolean[] = [];
  const hardcover = {
    key: MetadataProviderKey.HARDCOVER,
    search: vi.fn(() => {
      lanes.push(isBackgroundWork());
      return Promise.resolve([]);
    }),
  };
  const repo = {
    readCursor: vi.fn().mockResolvedValue(0),
    writeCursor: vi.fn().mockResolvedValue(undefined),
    pending: vi.fn().mockResolvedValueOnce([BOOK]).mockResolvedValue([]),
    upsert: vi.fn(),
  };
  const registry = { find: vi.fn((key: string) => (key === MetadataProviderKey.HARDCOVER ? hardcover : undefined)) };
  const service = new CommunityRatingBackfillService(repo as never, registry as never);
  return { service, lanes, repo };
}

describe('CommunityRatingBackfillService', () => {
  it('asks Hardcover as background work during the full pass, so a person searching is served first', async () => {
    const { service, lanes } = setup();

    service.start(true);
    await vi.waitFor(() => expect(service.status().running).toBe(false));

    expect(lanes).toEqual([true]);
  });

  it('asks as a person for a sample, which an admin waits on', async () => {
    const { service, lanes, repo } = setup();
    repo.pending.mockReset().mockResolvedValue([BOOK]);

    await service.sample({ limit: 1, write: false });

    expect(lanes).toEqual([false]);
  });
});
