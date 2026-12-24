import { Injectable, Logger } from '@nestjs/common';
import {
  Permission,
  type DiscoverFillProgress,
  type DiscoverHiddenKind,
  type DiscoverOverview,
  type DiscoverRefreshStatus,
  type DiscoverShelfPreferences,
} from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { orderTabs } from './discover-genres';
import { normalizePreferences, validatePreferences, withHiddenEntry, withoutHiddenEntry, type PreferencesBody } from './discover-limits';
import { DiscoverPageService } from './discover-page.service';
import { DiscoverRefreshService } from './discover-refresh.service';
import { DiscoverUserRepository } from './discover-user.repository';
import { DiscoverRepository } from './discover.repository';

/** The pass as everyone may see it: how far it got and its end code, without the site's own words or the request count. */
function fillOf(status: DiscoverRefreshStatus): DiscoverFillProgress {
  return {
    runId: status.runId,
    kind: status.kind,
    running: status.running,
    startedAt: status.startedAt,
    finishedAt: status.finishedAt,
    feedsOk: status.feedsOk,
    feedsFailed: status.feedsFailed,
    feedsPlanned: status.feedsPlanned,
    currentSource: status.currentSource,
    doneSources: status.doneSources,
    errorCode: status.errorCode,
  };
}

/** The page frame (tabs, freshness) and the user's shelf choices. No outside call is made here. */
@Injectable()
export class DiscoverService {
  private readonly logger = new Logger(DiscoverService.name);

  constructor(
    private readonly repo: DiscoverRepository,
    private readonly users: DiscoverUserRepository,
    private readonly pages: DiscoverPageService,
    private readonly refresh: DiscoverRefreshService,
  ) {}

  /** Why a feed failed is for those who may refresh; everyone else sees when and how many, not the error. */
  async overview(user: RequestUser): Promise<DiscoverOverview> {
    const showErrors = user.isSuperuser || user.permissions.includes(Permission.ManageMetadataConfig);
    const [scores, feeds, latest] = await Promise.all([this.pages.tabScores(user.id), this.repo.listFeeds(), this.refresh.latest()]);
    const refreshedAt = feeds.reduce<Date | null>(
      (newest, feed) => (feed.lastSuccessAt && (!newest || feed.lastSuccessAt > newest) ? feed.lastSuccessAt : newest),
      null,
    );
    return {
      tabs: orderTabs(scores),
      refreshedAt: refreshedAt?.toISOString() ?? null,
      fill: latest && fillOf(latest),
      feeds: feeds.map((feed) => ({
        key: feed.feedKey,
        lastAttemptAt: feed.lastAttemptAt?.toISOString() ?? null,
        lastSuccessAt: feed.lastSuccessAt?.toISOString() ?? null,
        lastError: showErrors ? feed.lastError : null,
        itemCount: feed.itemCount,
      })),
    };
  }

  async preferences(user: RequestUser): Promise<DiscoverShelfPreferences> {
    return normalizePreferences(await this.users.preferences(user.id));
  }

  async savePreferences(user: RequestUser, body: PreferencesBody): Promise<DiscoverShelfPreferences> {
    const preferences = await this.edit(user, (stored) => validatePreferences(body, stored));
    this.logger.log(
      `[discover.preferences] [save] user=${user.id} order=${preferences.order.length} hidden=${preferences.hidden.length} hiddenBooks=${preferences.hiddenBooks.length} hiddenAuthors=${preferences.hiddenAuthors.length} hiddenLists=${preferences.hiddenLists.length}`,
    );
    return preferences;
  }

  /** "Not interested", "Hide author", "Hide list": one entry added to what is stored, never a whole list sent back. */
  async hide(user: RequestUser, kind: DiscoverHiddenKind, entry: { key: string; label: string }): Promise<DiscoverShelfPreferences> {
    const preferences = await this.edit(user, (stored) => withHiddenEntry(stored, kind, entry, new Date().toISOString()));
    this.logger.log(`[discover.hidden] [end] userId=${user.id} kind=${kind} action=hide count=${this.hiddenCount(preferences, kind)} - entry hidden`);
    return preferences;
  }

  async unhide(user: RequestUser, kind: DiscoverHiddenKind, key: string): Promise<DiscoverShelfPreferences> {
    const preferences = await this.edit(user, (stored) => withoutHiddenEntry(stored, kind, key));
    this.logger.log(
      `[discover.hidden] [end] userId=${user.id} kind=${kind} action=unhide count=${this.hiddenCount(preferences, kind)} - entry shown again`,
    );
    return preferences;
  }

  private async edit(user: RequestUser, change: (stored: DiscoverShelfPreferences) => DiscoverShelfPreferences): Promise<DiscoverShelfPreferences> {
    return normalizePreferences(await this.users.editPreferences(user.id, (data) => ({ ...change(normalizePreferences(data)) })));
  }

  private hiddenCount(preferences: DiscoverShelfPreferences, kind: DiscoverHiddenKind): number {
    return { books: preferences.hiddenBooks, authors: preferences.hiddenAuthors, lists: preferences.hiddenLists }[kind].length;
  }
}
