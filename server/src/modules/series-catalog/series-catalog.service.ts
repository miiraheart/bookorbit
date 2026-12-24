import { Injectable, Logger } from '@nestjs/common';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { ProviderConfigService } from '../metadata-preferences/provider-config.service';
import { catalogColumns, nextRefreshAt, type CatalogLinkState } from './catalog-summary';
import { ProviderThrottleError } from '../metadata-fetch/provider-throttle.error';
import { pickHardcoverSeries, toCatalogEntries } from './hardcover-catalog';
import { HardcoverCatalogClient, SeriesCatalogProviderError } from './hardcover-catalog.client';
import { SeriesCatalogRepository } from './series-catalog.repository';

const DAY_MS = 86_400_000;

/** How one series read ended, for the run's counts. */
export interface SeriesReadOutcome {
  state: CatalogLinkState | 'failed';
  calls: number;
  errorCode: string | null;
}

/**
 * Reads one series from Hardcover into the catalogue: resolves which provider series it is, reads all
 * of it, and stores its entries and the columns the series row keeps. A request to slow down is left to
 * the run, which pauses.
 */
@Injectable()
export class SeriesCatalogService {
  private readonly logger = new Logger(SeriesCatalogService.name);

  constructor(
    private readonly repo: SeriesCatalogRepository,
    private readonly hardcover: HardcoverCatalogClient,
    private readonly providerConfig: ProviderConfigService,
  ) {}

  /** The server's Hardcover key, or null when Hardcover is off or has no key. */
  async hardcoverKey(): Promise<string | null> {
    const { enabled, apiKey } = (await this.providerConfig.getConfig()).hardcover;
    return enabled && apiKey ? apiKey : null;
  }

  async readSeries(seriesId: number, apiKey: string, now: Date = new Date()): Promise<SeriesReadOutcome> {
    const event = 'series_catalog.refresh';
    const startedAt = Date.now();
    const link = await this.repo.findLink(seriesId);
    if (!link) return { state: 'failed', calls: 0, errorCode: 'series_gone' };
    this.logger.log(`[${event}] [start] seriesId=${seriesId} provider=hardcover source=${link.linkSource} - refresh started`);
    let calls = 0;
    if (link.linkSource === 'manual' && link.linkState !== 'linked') {
      // A person said the series is not on Hardcover: that stands, and is only looked at again later.
      await this.repo.reschedule(seriesId, nextRefreshAt({ state: 'not_found', finished: false, nextReleaseDate: null }, now)!);
      this.logEnd(event, seriesId, startedAt, link.linkState, 0, 0);
      return { state: link.linkState, calls: 0, errorCode: null };
    }
    try {
      let providerSeriesId = link.linkState === 'linked' && link.providerSeriesId ? Number(link.providerSeriesId) : null;
      if (!providerSeriesId) {
        const candidates = await this.hardcover.seriesByName(link.seriesName, apiKey);
        calls++;
        const pick = pickHardcoverSeries(candidates.map((series) => ({ ...series, book_series: [] })));
        if (pick.state !== 'linked') {
          const ambiguous = pick.state === 'ambiguous';
          await this.repo.saveLink(seriesId, {
            state: pick.state,
            providerSeriesId: null,
            providerSlug: null,
            candidates: ambiguous
              ? candidates
                  .filter((series) => series.canonical_id === null)
                  .map((series) => ({ id: String(series.id), name: series.name, booksCount: series.books_count }))
              : null,
            finished: null,
            nextRefreshAt: nextRefreshAt({ state: pick.state, finished: false, nextReleaseDate: null }, now),
            errorCode: null,
            fetched: true,
          });
          this.logEnd(event, seriesId, startedAt, pick.state, calls, 0);
          return { state: pick.state, calls, errorCode: null };
        }
        providerSeriesId = pick.series.id;
      }

      const read = await this.hardcover.seriesWithBooks(providerSeriesId, apiKey);
      calls += read.calls;
      const entries = toCatalogEntries(read.series, now);
      const columns = catalogColumns(entries);
      await this.repo.writeEntries(seriesId, entries, columns);
      const outcome = {
        providerSlug: read.series.slug,
        finished: read.series.is_completed,
        nextRefreshAt: nextRefreshAt({ state: 'linked', finished: read.series.is_completed === true, nextReleaseDate: columns.nextReleaseDate }, now),
      };
      if (link.linkSource === 'manual') await this.repo.recordManualRead(seriesId, String(providerSeriesId), outcome);
      else {
        await this.repo.saveLink(seriesId, {
          ...outcome,
          state: 'linked',
          providerSeriesId: String(read.series.id),
          candidates: null,
          errorCode: null,
          fetched: true,
        });
      }
      this.logEnd(event, seriesId, startedAt, 'linked', calls, entries.length);
      return { state: 'linked', calls, errorCode: null };
    } catch (err) {
      if (err instanceof ProviderThrottleError) throw err;
      // The last good read stays; the series is tried again tomorrow, so one that always breaks never blocks the rest.
      const known = err instanceof SeriesCatalogProviderError;
      await this.repo.recordFailure(seriesId, known ? err.code : 'unexpected', new Date(now.getTime() + DAY_MS));
      if (!known) throw err;
      this.logger.warn(
        `[${event}] [fail] seriesId=${seriesId} durationMs=${Date.now() - startedAt} calls=${calls} errorClass=${err.name} error="${sanitizeLogValue(err.code)}" - refresh failed`,
      );
      return { state: 'failed', calls, errorCode: err.code };
    }
  }

  private logEnd(event: string, seriesId: number, startedAt: number, state: string, calls: number, entries: number): void {
    this.logger.log(
      `[${event}] [end] seriesId=${seriesId} durationMs=${Date.now() - startedAt} state=${state} calls=${calls} entries=${entries} - refresh completed`,
    );
  }
}
