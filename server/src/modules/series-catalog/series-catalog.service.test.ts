import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ProviderThrottleError } from '../metadata-fetch/provider-throttle.error';
import type { HardcoverSeriesAnswer } from './hardcover-catalog';
import { SeriesCatalogProviderError } from './hardcover-catalog.client';
import { SeriesCatalogService } from './series-catalog.service';

const WOT = (
  JSON.parse(readFileSync(join(__dirname, 'test-fixtures', 'hardcover-series-the-wheel-of-time.json'), 'utf8')) as {
    data: { series: HardcoverSeriesAnswer[] };
  }
).data.series;
const NOW = new Date('2026-12-18T12:00:00Z');

/** A series as the name lookup answers it: no book rows. */
const withoutRows = (series: HardcoverSeriesAnswer) => ({ ...series, book_series: undefined });

function setup(link: Partial<{ linkSource: 'auto' | 'manual'; linkState: string; providerSeriesId: string | null }> = {}) {
  const repo = {
    findLink: vi.fn().mockResolvedValue({
      seriesId: 7367,
      seriesName: 'The Wheel of Time',
      providerSeriesId: null,
      linkSource: 'auto',
      linkState: 'not_found',
      candidates: [],
      ...link,
    }),
    saveLink: vi.fn().mockResolvedValue(undefined),
    writeEntries: vi.fn().mockResolvedValue(undefined),
    recordFailure: vi.fn().mockResolvedValue(undefined),
    reschedule: vi.fn().mockResolvedValue(undefined),
    recordManualRead: vi.fn().mockResolvedValue(undefined),
  };
  const hardcover = {
    seriesByName: vi.fn().mockResolvedValue(WOT.map(withoutRows)),
    seriesWithBooks: vi.fn().mockResolvedValue({ series: WOT.find((series) => series.id === 1097), calls: 1 }),
  };
  const providerConfig = { getConfig: vi.fn().mockResolvedValue({ hardcover: { enabled: true, apiKey: 'key' } }) };
  return { service: new SeriesCatalogService(repo as never, hardcover as never, providerConfig as never), repo, hardcover };
}

describe('SeriesCatalogService.readSeries', () => {
  it('links The Wheel of Time to the real series, stores its books and the columns, and plans the next read', async () => {
    const { service, repo, hardcover } = setup();

    await expect(service.readSeries(7367, 'key', NOW)).resolves.toEqual({ state: 'linked', calls: 2, errorCode: null });

    expect(hardcover.seriesWithBooks).toHaveBeenCalledWith(1097, 'key');
    const [, entries, columns] = repo.writeEntries.mock.calls[0]!;
    expect(entries).toHaveLength(34);
    expect(columns).toEqual({ lastReleasedPosition: '14', releasedMainCount: 14, announcedCount: 0, nextReleaseDate: null });
    expect(repo.saveLink).toHaveBeenCalledWith(
      7367,
      expect.objectContaining({ state: 'linked', providerSeriesId: '1097', finished: true, nextRefreshAt: new Date('2027-01-17T12:00:00Z') }),
    );
  });

  it('asks a person when two real series carry the name, reading neither', async () => {
    const { service, repo, hardcover } = setup();
    const real = WOT.find((series) => series.id === 1097)!;
    hardcover.seriesByName.mockResolvedValue([real, { ...real, id: 5, name: 'The Wheel of Time', books_count: 3 }].map(withoutRows));

    await expect(service.readSeries(7367, 'key', NOW)).resolves.toMatchObject({ state: 'ambiguous' });

    expect(hardcover.seriesWithBooks).not.toHaveBeenCalled();
    expect(repo.saveLink).toHaveBeenCalledWith(
      7367,
      expect.objectContaining({
        state: 'ambiguous',
        nextRefreshAt: null,
        candidates: [expect.objectContaining({ id: '1097' }), expect.objectContaining({ id: '5' })],
      }),
    );
  });

  it('keeps a series a person picked, without looking its name up again', async () => {
    const { service, hardcover } = setup({ linkSource: 'manual', linkState: 'linked', providerSeriesId: '1097' });

    await service.readSeries(7367, 'key', NOW);

    expect(hardcover.seriesByName).not.toHaveBeenCalled();
    expect(hardcover.seriesWithBooks).toHaveBeenCalledWith(1097, 'key');
  });

  it('plans the next read of a series a person picked, so it is not due again at once', async () => {
    const { service, repo } = setup({ linkSource: 'manual', linkState: 'linked', providerSeriesId: '1097' });

    await service.readSeries(7367, 'key', NOW);

    expect(repo.saveLink).not.toHaveBeenCalled();
    expect(repo.recordManualRead).toHaveBeenCalledWith(
      7367,
      '1097',
      expect.objectContaining({ finished: true, nextRefreshAt: new Date('2027-01-17T12:00:00Z') }),
    );
  });

  it('reads a series it already linked by its id, so a namesake or a new name on Hardcover changes nothing', async () => {
    const { service, hardcover } = setup({ linkState: 'linked', providerSeriesId: '1097' });

    await expect(service.readSeries(7367, 'key', NOW)).resolves.toMatchObject({ state: 'linked', calls: 1 });

    expect(hardcover.seriesByName).not.toHaveBeenCalled();
  });

  it('puts a series that breaks the read off to tomorrow before the run fails, so it cannot block the others', async () => {
    const { service, repo } = setup();
    repo.writeEntries.mockRejectedValueOnce(new Error('value too long'));

    await expect(service.readSeries(7367, 'key', NOW)).rejects.toThrow('value too long');

    expect(repo.recordFailure).toHaveBeenCalledWith(7367, 'unexpected', new Date('2026-12-19T12:00:00Z'));
  });

  it('leaves a series a person said is not on Hardcover, asking nothing and checking again in a month', async () => {
    const { service, repo, hardcover } = setup({ linkSource: 'manual', linkState: 'not_found', providerSeriesId: null });

    await expect(service.readSeries(7367, 'key', NOW)).resolves.toEqual({ state: 'not_found', calls: 0, errorCode: null });

    expect(hardcover.seriesByName).not.toHaveBeenCalled();
    expect(repo.saveLink).not.toHaveBeenCalled();
    expect(repo.reschedule).toHaveBeenCalledWith(7367, new Date('2027-01-17T12:00:00Z'));
  });

  it('notes a series Hardcover does not know, and tries again in a month', async () => {
    const { service, repo, hardcover } = setup();
    hardcover.seriesByName.mockResolvedValue([]);

    await expect(service.readSeries(7367, 'key', NOW)).resolves.toMatchObject({ state: 'not_found', calls: 1 });
    expect(repo.saveLink).toHaveBeenCalledWith(
      7367,
      expect.objectContaining({ state: 'not_found', nextRefreshAt: new Date('2027-01-17T12:00:00Z') }),
    );
  });

  it('keeps the last good read when Hardcover cannot answer, and lets a request to slow down reach the run', async () => {
    const { service, repo, hardcover } = setup();
    hardcover.seriesByName.mockRejectedValueOnce(new SeriesCatalogProviderError('provider_unavailable'));
    await expect(service.readSeries(7367, 'key', NOW)).resolves.toEqual({ state: 'failed', calls: 0, errorCode: 'provider_unavailable' });
    expect(repo.writeEntries).not.toHaveBeenCalled();
    expect(repo.recordFailure).toHaveBeenCalledWith(7367, 'provider_unavailable', new Date('2026-12-19T12:00:00Z'));

    hardcover.seriesByName.mockRejectedValueOnce(new ProviderThrottleError(30));
    await expect(service.readSeries(7367, 'key', NOW)).rejects.toBeInstanceOf(ProviderThrottleError);
  });
});
