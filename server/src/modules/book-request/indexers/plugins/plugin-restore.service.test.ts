import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { IndexerRegistry } from '../indexer-registry';
import { PluginBackupStore } from './plugin-backup.store';
import { PluginInstallService } from './plugin-install.service';
import { PluginLoaderService } from './plugin-loader.service';
import { PluginReplaceService } from './plugin-replace.service';
import { PluginRestoreService } from './plugin-restore.service';
import type { PluginRunsService } from './plugin-runs.service';
import type { PluginUpdateService } from './plugin-update.service';

const someone = { id: 1, name: 'someone' };

function plugin(version: string): string {
  return `export default {
  apiVersion: 1,
  version: '${version}',
  type: 'example-tracker',
  label: 'Example Tracker',
  requiresCredential: false,
  credentialKind: null,
  mediaKinds: ['ebook'],
  usesCategories: false,
  seedsBack: false,
  search: async () => [],
  test: async () => ({ success: true }),
  resolveFile: async () => null,
};
`;
}

describe('PluginRestoreService', () => {
  let appDataPath: string;
  let installer: PluginInstallService;
  let restorer: PluginRestoreService;
  let backups: PluginBackupStore;
  let updates: { disableAutomatic: ReturnType<typeof vi.fn> };
  let runs: { execute: ReturnType<typeof vi.fn>; exclusive: ReturnType<typeof vi.fn> };
  let adapters: Map<string, { type: string }>;

  const live = () => readFile(join(appDataPath, 'plugins', 'indexers', 'example-tracker', 'index.mjs'), 'utf8');

  beforeEach(async () => {
    appDataPath = await mkdtemp(join(tmpdir(), 'bookorbit-restore-'));
    const loader = new PluginLoaderService({ appDataPath } as never, {} as never);
    adapters = new Map<string, { type: string }>();
    const registry = {
      register: (adapter: { type: string }) => void adapters.set(adapter.type, adapter),
      unregister: (type: string) => void adapters.delete(type),
      all: () => [...adapters.values()],
    } as unknown as IndexerRegistry;
    backups = new PluginBackupStore(loader);
    const replacer = new PluginReplaceService(loader, registry, backups);
    runs = {
      execute: vi.fn(async (_request: unknown, work: (run: { id: number }) => Promise<{ result: unknown }>) => ({
        run: { id: 9 },
        result: (await work({ id: 9 })).result,
      })),
      exclusive: vi.fn((operation: () => Promise<unknown>) => operation()),
    };
    installer = new PluginInstallService({ appDataPath } as never, registry, loader, {} as never, replacer, runs as unknown as PluginRunsService);
    updates = { disableAutomatic: vi.fn().mockResolvedValue(true) };
    restorer = new PluginRestoreService(
      backups,
      installer,
      replacer,
      runs as unknown as PluginRunsService,
      updates as unknown as PluginUpdateService,
    );
  });

  afterEach(async () => {
    await rm(appDataPath, { recursive: true, force: true });
  });

  it('puts the kept version back, keeps the replaced one in turn, and switches automatic updates off', async () => {
    await installer.install(plugin('1.0.0'), someone);
    await installer.install(plugin('1.1.0'), someone);

    const result = await restorer.restore('example-tracker', someone);

    expect(result).toEqual({ runId: 9, type: 'example-tracker', label: 'Example Tracker', version: '1.0.0', autoUpdateTurnedOff: true });
    expect(runs.execute).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'restore', fromVersion: '1.1.0', toVersion: '1.0.0', requestedByUserId: 1 }),
      expect.any(Function),
    );
    await expect(live()).resolves.toBe(plugin('1.0.0'));
    await expect(restorer.list()).resolves.toEqual([expect.objectContaining({ directory: 'example-tracker', version: '1.1.0' })]);
    expect(updates.disableAutomatic).toHaveBeenCalledWith('example-tracker');
  });

  /** The plugin a restore exists for is often one that no longer loads, so it is found by folder. */
  it('restores over a file that no longer loads', async () => {
    await installer.install(plugin('1.0.0'), someone);
    await installer.install(plugin('1.1.0'), someone);
    await writeFile(join(appDataPath, 'plugins', 'indexers', 'example-tracker', 'index.mjs'), 'export default {};\n');
    adapters.clear();

    await expect(restorer.restore('example-tracker', someone)).resolves.toMatchObject({ version: '1.0.0' });
    await expect(live()).resolves.toBe(plugin('1.0.0'));
  });

  it('refuses before any run when nothing is kept', async () => {
    await installer.install(plugin('1.0.0'), someone);
    runs.execute.mockClear();

    await expect(restorer.restore('example-tracker', someone)).rejects.toThrow(/no earlier version/i);
    expect(runs.execute).not.toHaveBeenCalled();
  });

  it('refuses a folder name outside the plugin directory', async () => {
    await expect(restorer.restore('../elsewhere', someone)).rejects.toThrow(/not usable/i);
  });
});
