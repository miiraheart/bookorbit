import { Body, Controller, Delete, Get, Header, HttpCode, HttpStatus, Param, ParseIntPipe, Patch, Post, Query, Req } from '@nestjs/common';

import { AuditAction, AuditResource, Permission } from '@bookorbit/types';

import { Auditable } from '../../common/decorators/auditable.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { AuthorSearchDto, CalendarQueryDto, FollowAuthorDto, FollowSeriesDto, MonitorVolumeDto, UpdateWatchDto } from './dto/watches.dto';
import { SeriesNudgesService } from './series-nudges.service';
import { WatchAuthorService } from './watch-author.service';
import { WatchCalendarService } from './watch-calendar.service';
import { WatchFollowService } from './watch-follow.service';
import { WatchUpgradeRequestService } from './watch-upgrade-request.service';
import { WatchUpgradeService } from './watch-upgrade.service';

/** Follow and Monitor: series follows, volume watches, the upcoming calendar and follow prompts. */
@Controller('watches')
export class WatchesController {
  constructor(
    private readonly follow: WatchFollowService,
    private readonly calendar: WatchCalendarService,
    private readonly nudges: SeriesNudgesService,
    private readonly upgrades: WatchUpgradeService,
    private readonly authors: WatchAuthorService,
    private readonly upgradeRequests: WatchUpgradeRequestService,
  ) {}

  @Get()
  list(@CurrentUser() user: RequestUser) {
    return this.follow.list(user);
  }

  @Get('calendar')
  upcoming(@Query() query: CalendarQueryDto, @CurrentUser() user: RequestUser) {
    return this.calendar.upcoming(user, query.from, query.to);
  }

  @Get('calendar/feed')
  feed(@Req() req: { headers: Record<string, string | undefined>; protocol?: string }, @CurrentUser() user: RequestUser) {
    return this.calendar.feed(user, false, origin(req));
  }

  @Post('calendar/feed/rotate')
  rotate(@Req() req: { headers: Record<string, string | undefined>; protocol?: string }, @CurrentUser() user: RequestUser) {
    return this.calendar.feed(user, true, origin(req));
  }

  @Get('authors/search')
  searchAuthors(@Query() query: AuthorSearchDto) {
    return this.authors.search(query.q);
  }

  @Post('authors')
  async followAuthor(@Body() dto: FollowAuthorDto, @CurrentUser() user: RequestUser) {
    return this.follow.get(await this.authors.follow(dto, user), user);
  }

  @Get('upgrade-offers')
  upgradeOffers(@CurrentUser() user: RequestUser) {
    return this.upgradeRequests.offers(user);
  }

  /** Her tap on "Get the better edition" for one book: the only request a follow files past the library check. */
  @Post('tracks/:trackId/better-edition')
  @RequirePermission(Permission.BookRequestAccess)
  requestBetterEdition(@Param('trackId', ParseIntPipe) trackId: number, @CurrentUser() user: RequestUser) {
    return this.upgradeRequests.requestBetterEdition(trackId, user);
  }

  @Get('upgrades')
  pendingUpgrades(@CurrentUser() user: RequestUser) {
    return this.upgrades.pending(user);
  }

  @Post('upgrades/:upgradeId/keep')
  @HttpCode(HttpStatus.NO_CONTENT)
  keepBoth(@Param('upgradeId', ParseIntPipe) upgradeId: number, @CurrentUser() user: RequestUser) {
    return this.upgrades.keep(upgradeId, user);
  }

  @Post('upgrades/:upgradeId/remove-old')
  @RequirePermission(Permission.LibraryDeleteBooks)
  @Auditable({
    action: AuditAction.BookBulkDelete,
    resource: AuditResource.Book,
    getMeta: (_req, responseBody) => responseBody as Record<string, unknown>,
    description: () => 'Removed the older copy after an upgrade',
  })
  removeOld(@Param('upgradeId', ParseIntPipe) upgradeId: number, @CurrentUser() user: RequestUser) {
    return this.upgrades.remove(upgradeId, user);
  }

  @Get('prompts')
  prompts(@CurrentUser() user: RequestUser) {
    return this.nudges.prompts(user);
  }

  @Post('prompts/:promptId/decline')
  @HttpCode(HttpStatus.NO_CONTENT)
  decline(@Param('promptId', ParseIntPipe) promptId: number, @CurrentUser() user: RequestUser) {
    return this.nudges.decline(promptId, user);
  }

  @Post('series/:seriesId')
  async followSeries(@Param('seriesId', ParseIntPipe) seriesId: number, @Body() dto: FollowSeriesDto, @CurrentUser() user: RequestUser) {
    const watch = await this.follow.followSeries(seriesId, dto, user);
    await this.nudges.followed(seriesId, user);
    return watch;
  }

  @Post('series/:seriesId/volumes/:volumeId')
  monitorVolume(
    @Param('seriesId', ParseIntPipe) seriesId: number,
    @Param('volumeId', ParseIntPipe) volumeId: number,
    @Body() dto: MonitorVolumeDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.follow.monitorVolume(seriesId, volumeId, dto, user);
  }

  @Get(':watchId')
  get(@Param('watchId', ParseIntPipe) watchId: number, @CurrentUser() user: RequestUser) {
    return this.follow.get(watchId, user);
  }

  @Get(':watchId/events')
  events(@Param('watchId', ParseIntPipe) watchId: number, @CurrentUser() user: RequestUser) {
    return this.follow.events(watchId, user);
  }

  @Patch(':watchId')
  update(@Param('watchId', ParseIntPipe) watchId: number, @Body() dto: UpdateWatchDto, @CurrentUser() user: RequestUser) {
    return this.follow.update(watchId, dto, user);
  }

  @Delete(':watchId')
  @HttpCode(HttpStatus.NO_CONTENT)
  stop(@Param('watchId', ParseIntPipe) watchId: number, @CurrentUser() user: RequestUser) {
    return this.follow.stop(watchId, user);
  }
}

/** The calendar as an ICS feed, for calendar apps that cannot sign in: the token is the key. */
@Controller('calendar-feed')
export class CalendarFeedController {
  constructor(private readonly calendar: WatchCalendarService) {}

  @Public()
  @Get(':token')
  @Header('Content-Type', 'text/calendar; charset=utf-8')
  @Header('Cache-Control', 'private, max-age=900')
  ics(@Param('token') token: string) {
    return this.calendar.ics(token);
  }
}

function origin(req: { headers: Record<string, string | undefined>; protocol?: string }): string {
  const host = req.headers['x-forwarded-host'] ?? req.headers.host ?? 'localhost';
  const protocol = req.headers['x-forwarded-proto'] ?? req.protocol ?? 'https';
  return `${protocol.split(',')[0]}://${host.split(',')[0]}`;
}
