import { Injectable, Logger } from '@nestjs/common';
import { Permission, type DiscoverOverview, type DiscoverShelfPreferences } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { orderTabs } from './discover-genres';
import { normalizePreferences, validatePreferences, type PreferencesBody } from './discover-limits';
import { DiscoverPageService } from './discover-page.service';
import { DiscoverRefreshService } from './discover-refresh.service';
import { DiscoverUserRepository } from './discover-user.repository';
import { DiscoverRepository } from './discover.repository';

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
    const [scores, feeds] = await Promise.all([this.pages.tabScores(user.id), this.repo.listFeeds()]);
    const refreshedAt = feeds.reduce<Date | null>(
      (newest, feed) => (feed.lastSuccessAt && (!newest || feed.lastSuccessAt > newest) ? feed.lastSuccessAt : newest),
      null,
    );
    return {
      tabs: orderTabs(scores),
      refreshedAt: refreshedAt?.toISOString() ?? null,
      refreshing: this.refresh.status().running,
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
    const preferences = validatePreferences(body, normalizePreferences(await this.users.preferences(user.id)));
    await this.users.savePreferences(user.id, { ...preferences });
    this.logger.log(
      `[discover.preferences] [save] user=${user.id} order=${preferences.order.length} hidden=${preferences.hidden.length} hiddenBooks=${preferences.hiddenBooks.length} hiddenAuthors=${preferences.hiddenAuthors.length} hiddenLists=${preferences.hiddenLists.length}`,
    );
    return preferences;
  }
}
