import { Body, Controller, Get, Param, ParseIntPipe, Put, Query } from '@nestjs/common';
import {
  AuditAction,
  AuditResource,
  Permission,
  type SeriesCatalogLink,
  type SeriesCatalogPage,
  type SeriesCatalogReviewPage,
} from '@bookorbit/types';

import { Auditable } from '../../common/decorators/auditable.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { PickSeriesCatalogLinkDto, SeriesCatalogReviewQueryDto } from './dto/series-catalog-link.dto';
import { SeriesCatalogPageQueryDto } from './dto/series-catalog-page.dto';
import { SeriesCatalogLinkService } from './series-catalog-link.service';
import { SeriesCatalogPageService } from './series-catalog-page.service';

@Controller('series')
export class SeriesCatalogController {
  constructor(
    private readonly links: SeriesCatalogLinkService,
    private readonly pages: SeriesCatalogPageService,
  ) {}

  /** Series waiting for a person to pick which Hardcover series they are. */
  @Get('catalog/review')
  @RequirePermission(Permission.LibraryEditMetadata)
  review(@CurrentUser() user: RequestUser, @Query() query: SeriesCatalogReviewQueryDto): Promise<SeriesCatalogReviewPage> {
    return this.links.review(user, query.after ?? 0);
  }

  /** The full series: owned, missing and announced books in order. A series the reader cannot see is not found. */
  @Get(':seriesId/catalog')
  page(
    @CurrentUser() user: RequestUser,
    @Param('seriesId', ParseIntPipe) seriesId: number,
    @Query() query: SeriesCatalogPageQueryDto,
  ): Promise<SeriesCatalogPage> {
    return this.pages.page(user, seriesId, query);
  }

  @Get(':seriesId/catalog/link')
  @RequirePermission(Permission.LibraryEditMetadata)
  link(@CurrentUser() user: RequestUser, @Param('seriesId', ParseIntPipe) seriesId: number): Promise<SeriesCatalogLink> {
    return this.links.link(user, seriesId);
  }

  @Put(':seriesId/catalog/link')
  @RequirePermission(Permission.LibraryEditMetadata)
  @Auditable({
    action: AuditAction.SeriesCatalogLink,
    resource: AuditResource.Series,
    getResourceId: (req) => Number(req.params['seriesId']),
    description: (req) => `Picked the Hardcover series of series #${req.params['seriesId']}`,
  })
  pick(
    @CurrentUser() user: RequestUser,
    @Param('seriesId', ParseIntPipe) seriesId: number,
    @Body() dto: PickSeriesCatalogLinkDto,
  ): Promise<SeriesCatalogLink> {
    return this.links.pick(user, seriesId, dto);
  }
}
