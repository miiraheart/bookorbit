import { BadRequestException, NotFoundException } from '@nestjs/common';

import { SeriesCatalogLinkService } from './series-catalog-link.service';

const editor = { id: 4, isSuperuser: false, permissions: [] } as never;
const AMBIGUOUS = {
  seriesId: 7367,
  seriesName: 'The Wheel of Time',
  providerSeriesId: null,
  linkSource: 'auto',
  linkState: 'ambiguous',
  candidates: [
    { id: '1097', name: 'The Wheel of Time', booksCount: 48 },
    { id: '5', name: 'The Wheel of Time', booksCount: 3 },
  ],
};

function setup(inLibraries = true) {
  const repo = {
    seriesInLibraries: vi.fn().mockResolvedValue(inLibraries),
    findLink: vi.fn().mockResolvedValue(AMBIGUOUS),
    saveLink: vi.fn().mockResolvedValue(undefined),
    ambiguous: vi.fn(),
  };
  const runs = { enqueue: vi.fn().mockResolvedValue({}) };
  const libraries = { findEditableLibraryIds: vi.fn().mockResolvedValue([1]) };
  const changes = { notify: vi.fn() };
  return { service: new SeriesCatalogLinkService(repo as never, runs as never, libraries as never, changes as never), repo, runs, changes };
}

describe('SeriesCatalogLinkService', () => {
  it('ties the series to the picked series for good and reads it at once', async () => {
    const { service, repo, runs, changes } = setup();

    await service.pick(editor, 7367, { providerSeriesId: '1097' });

    expect(repo.saveLink).toHaveBeenCalledWith(7367, expect.objectContaining({ state: 'linked', providerSeriesId: '1097', manualBy: 4 }));
    expect(runs.enqueue).toHaveBeenCalledWith('series', 7367, 4);
    expect(changes.notify).toHaveBeenCalledWith({ type: 'series-catalog', ownerId: null, state: true });
  });

  it('records that a series is not on Hardcover, so nobody is asked again', async () => {
    const { service, repo, runs } = setup();

    await service.pick(editor, 7367, { providerSeriesId: null });

    expect(repo.saveLink).toHaveBeenCalledWith(7367, expect.objectContaining({ state: 'not_found', manualBy: 4 }));
    expect(runs.enqueue).not.toHaveBeenCalled();
  });

  it('refuses a series that was not offered', async () => {
    const { service, repo } = setup();
    await expect(service.pick(editor, 7367, { providerSeriesId: '42' })).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.saveLink).not.toHaveBeenCalled();
  });

  it('answers not found for a series with no book in a library the person may edit, and writes nothing', async () => {
    const { service, repo } = setup(false);
    await expect(service.pick(editor, 7367, { providerSeriesId: '1097' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.link(editor, 7367)).rejects.toBeInstanceOf(NotFoundException);
    expect(repo.saveLink).not.toHaveBeenCalled();
  });

  it('lists the series to pick a page at a time', async () => {
    const { service, repo } = setup();
    repo.ambiguous.mockResolvedValue(Array.from({ length: 51 }, (_, i) => ({ seriesId: i + 1, seriesName: `S${i}`, candidates: [] })));

    const page = await service.review(editor, 0);

    expect(repo.ambiguous).toHaveBeenCalledWith([1], 0, 51);
    expect(page.items).toHaveLength(50);
    expect(page.nextAfter).toBe(50);
  });
});
