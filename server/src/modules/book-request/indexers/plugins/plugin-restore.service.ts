import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import type { IndexerPluginBackup, PluginRestoreResult } from '@bookorbit/types';

import { sanitizeLogValue } from '../../../../common/utils/log-sanitize.utils';
import { PluginBackupStore, type SavedPlugin } from './plugin-backup.store';
import { PluginInstallService, type PluginRequester } from './plugin-install.service';
import { PluginReplaceService, PluginRunFailure } from './plugin-replace.service';
import { PluginRunsService } from './plugin-runs.service';
import { PluginUpdateService } from './plugin-update.service';

/**
 * Puts back the plugin file kept from before the last change. It goes through the same swap as an
 * install, so the version it replaces becomes the backup in turn and a restore can itself be undone.
 * It works by folder, because the plugin a restore is for is often one that no longer loads.
 */
@Injectable()
export class PluginRestoreService {
  private readonly logger = new Logger(PluginRestoreService.name);

  constructor(
    private readonly backups: PluginBackupStore,
    private readonly installer: PluginInstallService,
    private readonly replacer: PluginReplaceService,
    private readonly runs: PluginRunsService,
    private readonly updates: PluginUpdateService,
  ) {}

  async list(): Promise<IndexerPluginBackup[]> {
    return await this.backups.list();
  }

  async restore(directory: string, requester: PluginRequester): Promise<PluginRestoreResult> {
    const saved = await this.savedFor(directory);
    // Checked before a run exists: a backup that is not a usable plugin will not become one on a retry.
    const inspection = await this.installer.inspect(saved.source);
    if (inspection.type !== saved.meta.type)
      throw new BadRequestException(`The kept file declares "${inspection.type}" instead of "${saved.meta.type}"`);

    const { result } = await this.runs.execute(this.installer.runRequest('restore', inspection, directory, saved.source, requester), async (run) => {
      const current = await this.backups.saved(directory);
      if (current?.meta.sha256 !== saved.meta.sha256) throw new PluginRunFailure('no-backup', 'The kept file changed while this restore waited');
      const outcome = await this.replacer.replace(directory, saved.source, inspection);
      const autoUpdateTurnedOff = await this.updates.disableAutomatic(inspection.type);
      this.logger.log(
        `[request_indexer.plugin_restore] [end] type=${inspection.type} directory="${sanitizeLogValue(directory)}" version=${inspection.version ?? 'none'} ` +
          `autoUpdateTurnedOff=${autoUpdateTurnedOff} user="${sanitizeLogValue(requester.name)}" - previous plugin version restored`,
      );
      return {
        result: {
          runId: run.id,
          type: inspection.type,
          label: inspection.label,
          ...(inspection.version ? { version: inspection.version } : {}),
          autoUpdateTurnedOff,
        },
        ending: { fromVersion: outcome.fromVersion ?? null },
      };
    });
    return result;
  }

  private async savedFor(directory: string): Promise<SavedPlugin> {
    const saved = await this.backups.saved(directory).catch(() => {
      throw new BadRequestException('That plugin folder name is not usable');
    });
    if (!saved) throw new BadRequestException('No earlier version of that plugin is kept');
    return saved;
  }
}
