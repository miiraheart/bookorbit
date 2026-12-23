import { mkdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import type { IndexerPluginRunError } from '@bookorbit/types';

import { sanitizeLogValue } from '../../../../common/utils/log-sanitize.utils';
import { IndexerRegistry } from '../indexer-registry';
import { PluginBackupStore, sha256Of, writeAtomically, type LivePluginFile } from './plugin-backup.store';
import { PluginIndexerAdapter } from './plugin-host';
import { PluginLoaderService } from './plugin-loader.service';

/** A module that has not finished loading in this long is treated as one that will not. */
export const PLUGIN_ACTIVATE_TIMEOUT_MS = 30_000;

export interface IncomingPlugin {
  type: string;
  label: string;
  version?: string;
}

export interface ReplaceOutcome {
  /** False when the file was already the one installed, which leaves the backup alone. */
  changed: boolean;
  fromVersion?: string;
}

/** A replacement that did not take, with the stable word the Jobs page shows for it. */
export class PluginRunFailure extends Error {
  constructor(
    readonly code: IndexerPluginRunError,
    message: string,
  ) {
    super(message);
    this.name = 'PluginRunFailure';
  }
}

/**
 * Puts a new plugin file in a folder and to work in this process, or leaves everything as it was.
 *
 * The outgoing file is parked before the new one is written, and becomes the backup only once the
 * new one has loaded. A file that will not load, or does not load in time, is taken out again, the
 * outgoing one is written back and loaded, and the parked copy is dropped.
 */
@Injectable()
export class PluginReplaceService {
  private readonly logger = new Logger(PluginReplaceService.name);

  constructor(
    private readonly loader: PluginLoaderService,
    private readonly registry: IndexerRegistry,
    private readonly backups: PluginBackupStore,
  ) {}

  async replace(directory: string, source: string, incoming: IncomingPlugin): Promise<ReplaceOutcome> {
    const folder = this.backups.folder(directory);
    const outgoing = await this.backups.live(directory);
    const loaded = this.loadedFrom(directory);
    if (outgoing && sha256Of(outgoing.source) === sha256Of(source)) {
      if (!loaded) await this.activate(directory, incoming.type);
      return { changed: false, ...(loaded?.plugin.version ? { fromVersion: loaded.plugin.version } : {}) };
    }

    const createdFolder = !(await exists(folder));
    // Only a plugin that runs is worth keeping: a file that already failed to load would be a backup nobody can restore to.
    if (outgoing && loaded) {
      await this.backups.park(directory, outgoing, {
        type: loaded.plugin.type,
        label: loaded.plugin.label,
        ...(loaded.plugin.version ? { version: loaded.plugin.version } : {}),
      });
    }

    await mkdir(folder, { recursive: true });
    await writeAtomically(join(folder, 'index.mjs'), source);
    try {
      await this.activate(directory, incoming.type);
    } catch (error) {
      await this.rollBack(directory, outgoing, loaded, createdFolder);
      throw error;
    }

    if (outgoing?.entry === 'index.js') await rm(join(folder, 'index.js'), { force: true });
    if (outgoing && loaded) await this.backups.promote(directory);
    if (loaded && loaded.type !== incoming.type) {
      this.registry.unregister(loaded.type);
      this.loader.forgetPlugin(loaded.type);
    }
    return { changed: true, ...(loaded?.plugin.version ? { fromVersion: loaded.plugin.version } : {}) };
  }

  /** The adapter this process loaded from that folder, if it is running. */
  loadedFrom(directory: string): PluginIndexerAdapter | undefined {
    return this.registry
      .all()
      .find(
        (adapter): adapter is PluginIndexerAdapter =>
          adapter instanceof PluginIndexerAdapter && this.loader.directoryForType(adapter.type) === directory,
      );
  }

  private async activate(directory: string, expectedType: string): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new PluginRunFailure('timed-out', `The plugin did not finish loading within ${PLUGIN_ACTIVATE_TIMEOUT_MS / 1000} seconds`)),
        PLUGIN_ACTIVATE_TIMEOUT_MS,
      );
      timer.unref();
    });
    try {
      const adapter = await Promise.race([this.loader.loadDirectory(directory), deadline]);
      if (adapter.type !== expectedType) {
        throw new PluginRunFailure('load-failed', `The file loaded as "${adapter.type}" instead of "${expectedType}"`);
      }
      this.registry.register(adapter);
      this.loader.forgetFailure(directory);
    } catch (error) {
      if (error instanceof PluginRunFailure) throw error;
      throw new PluginRunFailure('load-failed', `The plugin did not load: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      clearTimeout(timer);
    }
  }

  private async rollBack(
    directory: string,
    outgoing: LivePluginFile | null,
    loaded: PluginIndexerAdapter | undefined,
    createdFolder: boolean,
  ): Promise<void> {
    const folder = this.backups.folder(directory);
    try {
      if (!outgoing) {
        if (createdFolder) await rm(folder, { recursive: true, force: true });
        else await rm(join(folder, 'index.mjs'), { force: true });
      } else {
        if (outgoing.entry !== 'index.mjs') await rm(join(folder, 'index.mjs'), { force: true });
        await writeAtomically(join(folder, outgoing.entry), outgoing.source);
      }
      await this.backups.discard(directory);
      if (loaded) await this.activate(directory, loaded.type);
      else if (!outgoing) this.loader.forgetFailure(directory);
    } catch (error) {
      this.logger.error(
        `[request_indexer.plugin_replace] [fail] directory="${sanitizeLogValue(directory)}" errorClass=${error instanceof Error ? error.name : 'Error'} ` +
          `error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - previous plugin could not be put back`,
      );
    }
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}
