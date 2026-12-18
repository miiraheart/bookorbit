import { Module } from '@nestjs/common';

import { HardcoverPaceModule } from '../../common/provider-pace/hardcover-pace.module';
import { JobsModule } from '../jobs/jobs.module';
import { LibraryModule } from '../library/library.module';
import { MetadataPreferencesModule } from '../metadata-preferences/metadata-preferences.module';
import { HardcoverCatalogClient } from './hardcover-catalog.client';
import { SeriesCatalogJobSource } from './series-catalog-job-source';
import { SeriesCatalogLinkService } from './series-catalog-link.service';
import { SeriesCatalogRunner } from './series-catalog-runner.service';
import { SeriesCatalogRunsRepository } from './series-catalog-runs.repository';
import { SeriesCatalogController } from './series-catalog.controller';
import { SeriesCatalogRepository } from './series-catalog.repository';
import { SeriesCatalogService } from './series-catalog.service';

/**
 * The series catalogue: each series' full list of books from Hardcover, owned or not, read by a job
 * that shows on the Jobs page, and the review where a person picks a series Hardcover could not settle.
 */
@Module({
  imports: [HardcoverPaceModule, JobsModule, LibraryModule, MetadataPreferencesModule],
  controllers: [SeriesCatalogController],
  providers: [
    HardcoverCatalogClient,
    SeriesCatalogRepository,
    SeriesCatalogRunsRepository,
    SeriesCatalogService,
    SeriesCatalogLinkService,
    SeriesCatalogRunner,
    SeriesCatalogJobSource,
  ],
})
export class SeriesCatalogModule {}
