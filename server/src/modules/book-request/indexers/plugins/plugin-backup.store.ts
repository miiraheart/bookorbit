import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import type { IndexerPluginBackup } from '@bookorbit/types';

import { sanitizeLogValue } from '../../../../common/utils/log-sanitize.utils';
import { PluginLoaderService } from './plugin-loader.service';

/** Inside the plugin's own folder: never a top-level folder, because the loader treats each of those as a plugin. */
const SLOT = '.previous';
const SAVED = 'saved-source';
const META = 'meta.json';
const PENDING_PREFIX = 'pending-';
export const PLUGIN_ENTRYPOINTS = ['index.mjs', 'index.js'] as const;
export type PluginEntrypoint = (typeof PLUGIN_ENTRYPOINTS)[number];

export interface SavedPluginMeta {
  type: string;
  label: string;
  version?: string;
  sha256: string;
  entry: PluginEntrypoint;
  savedAt: string;
}

export interface SavedPlugin {
  meta: SavedPluginMeta;
  source: string;
}

export interface LivePluginFile {
  entry: PluginEntrypoint;
  source: string;
}

export function sha256Of(source: string): string {
  return createHash('sha256').update(source).digest('hex');
}

/**
 * The one file kept from before the last change to a plugin, in a `.previous` folder beside it.
 *
 * A replacement first parks the outgoing file as pending, and only a successful load promotes it
 * into the slot. So a file that would not load never costs the good backup, and a crash between
 * writing and loading leaves the outgoing file pending, which the next boot promotes.
 */
@Injectable()
export class PluginBackupStore {
  private readonly logger = new Logger(PluginBackupStore.name);

  constructor(private readonly loader: PluginLoaderService) {}

  /** The entry file the loader would read in that folder, as it stands on disk. */
  async live(directory: string): Promise<LivePluginFile | null> {
    for (const entry of PLUGIN_ENTRYPOINTS) {
      const source = await readOptional(join(this.folder(directory), entry));
      if (source !== null) return { entry, source };
    }
    return null;
  }

  async saved(directory: string): Promise<SavedPlugin | null> {
    return this.readPair(directory, '');
  }

  async park(directory: string, file: LivePluginFile, describe: Omit<SavedPluginMeta, 'sha256' | 'entry' | 'savedAt'>): Promise<void> {
    const slot = this.slot(directory);
    await mkdir(slot, { recursive: true, mode: 0o700 });
    const meta: SavedPluginMeta = { ...describe, sha256: sha256Of(file.source), entry: file.entry, savedAt: new Date().toISOString() };
    await writeAtomically(join(slot, PENDING_PREFIX + SAVED), file.source);
    await writeAtomically(join(slot, PENDING_PREFIX + META), JSON.stringify(meta));
  }

  /** The parked file becomes the backup. Source first, so a crash in between leaves a meta that no longer matches and is ignored. */
  async promote(directory: string): Promise<void> {
    const slot = this.slot(directory);
    await rename(join(slot, PENDING_PREFIX + SAVED), join(slot, SAVED));
    await rename(join(slot, PENDING_PREFIX + META), join(slot, META));
  }

  async discard(directory: string): Promise<void> {
    const slot = this.slot(directory);
    await rm(join(slot, PENDING_PREFIX + SAVED), { force: true });
    await rm(join(slot, PENDING_PREFIX + META), { force: true });
  }

  /** Every folder with a usable backup, for the settings page. Bounded by the number of installed plugins. */
  async list(): Promise<IndexerPluginBackup[]> {
    const backups: IndexerPluginBackup[] = [];
    for (const directory of await this.directories()) {
      const saved = await this.saved(directory);
      if (!saved) continue;
      // Restoring over a file that never loaded leaves the slot holding the file now live: nothing to go back to.
      const live = await this.live(directory);
      if (live && sha256Of(live.source) === saved.meta.sha256) continue;
      const { type, label, version, savedAt } = saved.meta;
      backups.push({ directory, type, label, ...(version ? { version } : {}), savedAt });
    }
    return backups;
  }

  /**
   * After a crash mid-replacement: a parked file that differs from the one now live is the version
   * that was replaced, so it becomes the backup; one equal to the live file was a rollback's leftover.
   */
  async recover(): Promise<number> {
    let promoted = 0;
    for (const directory of await this.directories()) {
      const pending = await this.readPair(directory, PENDING_PREFIX);
      if (!pending) {
        await this.discard(directory);
        continue;
      }
      const live = await this.live(directory);
      if (live && sha256Of(live.source) !== pending.meta.sha256) {
        await this.promote(directory);
        promoted += 1;
        this.logger.log(
          `[request_indexer.plugin_backup] [end] directory="${sanitizeLogValue(directory)}" - parked file kept as the backup after a restart`,
        );
      } else {
        await this.discard(directory);
      }
    }
    return promoted;
  }

  /** Contained in the plugin root, the same rule the installer and the loader keep. */
  folder(directory: string): string {
    if (!directory || directory.includes('/') || directory.includes('\\') || directory.includes('\0') || directory.startsWith('.')) {
      throw new Error('that plugin folder name is not usable');
    }
    const root = resolve(this.loader.root);
    const folder = resolve(root, directory);
    if (!folder.startsWith(root + '/')) throw new Error('that plugin folder escapes the plugin directory');
    return folder;
  }

  private slot(directory: string): string {
    return join(this.folder(directory), SLOT);
  }

  private async readPair(directory: string, prefix: string): Promise<SavedPlugin | null> {
    const slot = this.slot(directory);
    const [source, rawMeta] = await Promise.all([readOptional(join(slot, prefix + SAVED)), readOptional(join(slot, prefix + META))]);
    if (source === null || rawMeta === null) return null;
    const meta = parseMeta(rawMeta);
    // A meta written for another file (a crash between the two renames) describes nothing here.
    if (!meta || meta.sha256 !== sha256Of(source)) return null;
    return { meta, source };
  }

  private async directories(): Promise<string[]> {
    try {
      const entries = await readdir(this.loader.root, { withFileTypes: true });
      return entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.')).map((entry) => entry.name);
    } catch {
      return [];
    }
  }
}

function parseMeta(raw: string): SavedPluginMeta | null {
  try {
    const value = JSON.parse(raw) as Partial<SavedPluginMeta>;
    if (typeof value.type !== 'string' || typeof value.label !== 'string' || typeof value.sha256 !== 'string') return null;
    if (typeof value.savedAt !== 'string' || !PLUGIN_ENTRYPOINTS.includes(value.entry as PluginEntrypoint)) return null;
    return {
      type: value.type,
      label: value.label,
      ...(typeof value.version === 'string' ? { version: value.version } : {}),
      sha256: value.sha256,
      entry: value.entry as PluginEntrypoint,
      savedAt: value.savedAt,
    };
  } catch {
    return null;
  }
}

async function readOptional(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
}

export async function writeAtomically(path: string, source: string): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, source, { encoding: 'utf8', mode: 0o600 });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}
