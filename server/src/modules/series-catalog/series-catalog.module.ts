import { Module } from '@nestjs/common';

import { HardcoverPaceModule } from '../../common/provider-pace/hardcover-pace.module';
import { BookRequestModule } from '../book-request/book-request.module';
import { JobsModule } from '../jobs/jobs.module';
import { LibraryModule } from '../library/library.module';
import { MetadataPreferencesModule } from '../metadata-preferences/metadata-preferences.module';
import { SeriesModule } from '../series/series.module';
import { WorkMatchModule } from '../work-match/work-match.module';
import { HardcoverCatalogClient } from './hardcover-catalog.client';
import { SeriesCatalogJobSource } from './series-catalog-job-source';
import { SeriesCatalogLinkService } from './series-catalog-link.service';
import { SeriesCatalogPageService } from './series-catalog-page.service';
import { SeriesCatalogReadRepository } from './series-catalog-read.repository';
import { SeriesCatalogRunner } from './series-catalog-runner.service';
import { SeriesCatalogRunsRepository } from './series-catalog-runs.repository';
import { SeriesCatalogController } from './series-catalog.controller';
import { SeriesCatalogRepository } from './series-catalog.repository';
import { SeriesCatalogService } from './series-catalog.service';
import { SeriesOwnershipService } from './series-ownership.service';
import { SeriesSlotRequestsService } from './series-slot-requests.service';

/**
 * The series catalogue: each series' full list of books from Hardcover, owned or not, read by a job
 * that shows on the Jobs page, the full series page it feeds, and the review where a person picks a series Hardcover could not settle.
 */
@Module({
  imports: [BookRequestModule, HardcoverPaceModule, JobsModule, LibraryModule, MetadataPreferencesModule, SeriesModule, WorkMatchModule],
  controllers: [SeriesCatalogController],
  providers: [
    HardcoverCatalogClient,
    SeriesCatalogRepository,
    SeriesCatalogReadRepository,
    SeriesCatalogRunsRepository,
    SeriesCatalogService,
    SeriesCatalogLinkService,
    SeriesCatalogPageService,
    SeriesOwnershipService,
    SeriesSlotRequestsService,
    SeriesCatalogRunner,
    SeriesCatalogJobSource,
  ],
})
export class SeriesCatalogModule {}
