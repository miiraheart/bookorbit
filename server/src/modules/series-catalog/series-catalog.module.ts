import { Module } from '@nestjs/common';

import { BookModule } from '../book/book.module';
import { GoodreadsModule } from '../goodreads/goodreads.module';
import { LibraryModule } from '../library/library.module';
import { MetadataPreferencesModule } from '../metadata-preferences/metadata-preferences.module';
import { NotificationModule } from '../notification/notification.module';
import { ReadAloudPairsDataModule } from '../read-aloud-pairs/read-aloud-pairs-data.module';
import { UserBookStatusModule } from '../user-book-status/user-book-status.module';
import { HardcoverSeriesClient } from './hardcover-series.client';
import { ReadBackfillRepository } from './read-backfill.repository';
import { ReadBackfillService } from './read-backfill.service';
import { SeriesActionsService } from './series-actions.service';
import { SeriesCatalogController } from './series-catalog.controller';
import { SeriesCatalogRepository } from './series-catalog.repository';
import { SeriesCatalogService } from './series-catalog.service';
import { SeriesFactsRepository } from './series-facts.repository';
import { SeriesOrdersRepository } from './series-orders.repository';
import { SeriesSettingsRepository } from './series-settings.repository';
import { SeriesViewService } from './series-view.service';

/** Series as catalogues: volumes from Hardcover, matching, read state, the series screens' data. */
@Module({
  imports: [
    BookModule,
    GoodreadsModule,
    LibraryModule,
    MetadataPreferencesModule,
    NotificationModule,
    ReadAloudPairsDataModule,
    UserBookStatusModule,
  ],
  controllers: [SeriesCatalogController],
  providers: [
    HardcoverSeriesClient,
    ReadBackfillRepository,
    ReadBackfillService,
    SeriesActionsService,
    SeriesCatalogRepository,
    SeriesCatalogService,
    SeriesFactsRepository,
    SeriesOrdersRepository,
    SeriesSettingsRepository,
    SeriesViewService,
  ],
  exports: [
    HardcoverSeriesClient,
    SeriesSettingsRepository,
    SeriesCatalogRepository,
    SeriesCatalogService,
    SeriesFactsRepository,
    SeriesViewService,
    ReadBackfillRepository,
  ],
})
export class SeriesCatalogModule {}
