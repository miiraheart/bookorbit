import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { SeriesCatalogLink, SeriesCatalogReviewPage } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { JobChangesService } from '../jobs/job-changes.service';
import { LibraryService } from '../library/library.service';
import { PickSeriesCatalogLinkDto } from './dto/series-catalog-link.dto';
import { SeriesCatalogRunsRepository } from './series-catalog-runs.repository';
import { SeriesCatalogRepository } from './series-catalog.repository';

export const SERIES_CATALOG_REVIEW_PAGE = 50;
const NOT_ON_PROVIDER_RECHECK_MS = 30 * 86_400_000;

/**
 * A person settling which provider series a series is: the list of series waiting for that, and the
 * pick itself. Only series with a book in a library the person may edit can be settled.
 */
@Injectable()
export class SeriesCatalogLinkService {
  constructor(
    private readonly repo: SeriesCatalogRepository,
    private readonly runs: SeriesCatalogRunsRepository,
    private readonly libraries: LibraryService,
    private readonly changes: JobChangesService,
  ) {}

  async review(user: RequestUser, after = 0): Promise<SeriesCatalogReviewPage> {
    const libraryIds = await this.libraries.findEditableLibraryIds(user);
    const items = await this.repo.ambiguous(libraryIds, after, SERIES_CATALOG_REVIEW_PAGE + 1);
    const page = items.slice(0, SERIES_CATALOG_REVIEW_PAGE);
    return { items: page, nextAfter: items.length > SERIES_CATALOG_REVIEW_PAGE ? page.at(-1)!.seriesId : null };
  }

  async link(user: RequestUser, seriesId: number): Promise<SeriesCatalogLink> {
    await this.assertEditable(user, seriesId);
    const link = await this.repo.findLink(seriesId);
    if (!link) throw new NotFoundException('Series not found');
    return {
      seriesId: link.seriesId,
      seriesName: link.seriesName,
      state: link.linkState,
      manual: link.linkSource === 'manual',
      providerSeriesId: link.providerSeriesId,
      candidates: link.candidates,
    };
  }

  /** Ties the series to the picked candidate and reads it at once, or records that it is not on the provider. */
  async pick(user: RequestUser, seriesId: number, dto: PickSeriesCatalogLinkDto): Promise<SeriesCatalogLink> {
    await this.assertEditable(user, seriesId);
    const link = await this.repo.findLink(seriesId);
    if (!link) throw new NotFoundException('Series not found');
    const now = new Date();
    if (dto.providerSeriesId === null) {
      await this.repo.saveLink(seriesId, {
        state: 'not_found',
        providerSeriesId: null,
        providerSlug: null,
        candidates: null,
        finished: null,
        nextRefreshAt: new Date(now.getTime() + NOT_ON_PROVIDER_RECHECK_MS),
        errorCode: null,
        fetched: false,
        manualBy: user.id,
      });
    } else {
      if (!link.candidates.some((candidate) => candidate.id === dto.providerSeriesId)) {
        throw new BadRequestException('providerSeriesId must be one of the series offered');
      }
      await this.repo.saveLink(seriesId, {
        state: 'linked',
        providerSeriesId: dto.providerSeriesId,
        providerSlug: null,
        candidates: null,
        finished: null,
        nextRefreshAt: now,
        errorCode: null,
        fetched: false,
        manualBy: user.id,
      });
      await this.runs.enqueue('series', seriesId, user.id);
    }
    this.changes.notify({ type: 'series-catalog', ownerId: null, state: true });
    return this.link(user, seriesId);
  }

  private async assertEditable(user: RequestUser, seriesId: number): Promise<void> {
    const libraryIds = await this.libraries.findEditableLibraryIds(user);
    if (!(await this.repo.seriesInLibraries(seriesId, libraryIds))) throw new NotFoundException('Series not found');
  }
}
