import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { IndexerRegistry } from '../indexer-registry';
import { PluginBackupStore, sha256Of } from './plugin-backup.store';
import { PluginLoaderService } from './plugin-loader.service';
import { PLUGIN_ACTIVATE_TIMEOUT_MS, PluginReplaceService } from './plugin-replace.service';

function plugin(version: string, label = 'Example Tracker'): string {
  return [
    'export default {',
    '  apiVersion: 1,',
    `  version: '${version}',`,
    "  type: 'example-tracker',",
    `  label: '${label}',`,
    '  requiresCredential: false,',
    '  credentialKind: null,',
    "  mediaKinds: ['ebook'],",
    '  usesCategories: false,',
    '  seedsBack: false,',
    '  search: async () => [],',
    '  test: async () => ({ success: true }),',
    '  resolveFile: async () => null,',
    '};',
    '',
  ].join('\n');
}

const incoming = (version: string) => ({ type: 'example-tracker', label: 'Example Tracker', version });

function fakeRegistry() {
  const adapters = new Map<string, { type: string }>();
  return {
    register: vi.fn((adapter: { type: string }) => void adapters.set(adapter.type, adapter)),
    unregister: vi.fn((type: string) => void adapters.delete(type)),
    all: () => [...adapters.values()],
  };
}

describe('PluginReplaceService', () => {
  let appDataPath: string;
  let loader: PluginLoaderService;
  let backups: PluginBackupStore;
  let replacer: PluginReplaceService;

  const live = () => readFile(join(appDataPath, 'plugins', 'indexers', 'example-tracker', 'index.mjs'), 'utf8');

  beforeEach(async () => {
    appDataPath = await mkdtemp(join(tmpdir(), 'bookorbit-replace-'));
    loader = new PluginLoaderService({ appDataPath } as never, {} as never);
    backups = new PluginBackupStore(loader);
    replacer = new PluginReplaceService(loader, fakeRegistry() as unknown as IndexerRegistry, backups);
    await replacer.replace('example-tracker', plugin('1.0.0'), incoming('1.0.0'));
  });

  afterEach(async () => {
    vi.useRealTimers();
    await rm(appDataPath, { recursive: true, force: true });
  });

  it('keeps the version it replaced as the backup, with what it was', async () => {
    const outcome = await replacer.replace('example-tracker', plugin('1.1.0'), incoming('1.1.0'));

    expect(outcome).toEqual({ changed: true, fromVersion: '1.0.0' });
    await expect(live()).resolves.toBe(plugin('1.1.0'));
    await expect(backups.saved('example-tracker')).resolves.toMatchObject({
      source: plugin('1.0.0'),
      meta: { type: 'example-tracker', label: 'Example Tracker', version: '1.0.0', entry: 'index.mjs', sha256: sha256Of(plugin('1.0.0')) },
    });
    await expect(backups.list()).resolves.toEqual([expect.objectContaining({ directory: 'example-tracker', version: '1.0.0' })]);
  });

  /** Reinstalling the same file would otherwise overwrite the only backup with a copy of what is live. */
  it('leaves the backup alone when the file is the one already installed', async () => {
    await replacer.replace('example-tracker', plugin('1.1.0'), incoming('1.1.0'));

    await expect(replacer.replace('example-tracker', plugin('1.1.0'), incoming('1.1.0'))).resolves.toMatchObject({ changed: false });
    await expect(backups.saved('example-tracker')).resolves.toMatchObject({ meta: { version: '1.0.0' } });
  });

  it('puts the running version back, and keeps the old backup, when the new file will not load', async () => {
    await replacer.replace('example-tracker', plugin('1.1.0'), incoming('1.1.0'));
    vi.spyOn(loader, 'loadDirectory').mockRejectedValueOnce(new Error('broken on import'));

    await expect(replacer.replace('example-tracker', plugin('1.2.0'), incoming('1.2.0'))).rejects.toMatchObject({ code: 'load-failed' });

    await expect(live()).resolves.toBe(plugin('1.1.0'));
    await expect(backups.saved('example-tracker')).resolves.toMatchObject({ meta: { version: '1.0.0' } });
    expect(replacer.loadedFrom('example-tracker')?.plugin.version).toBe('1.1.0');
  });

  it('rolls back a file that never finishes loading', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let reached!: () => void;
    const loading = new Promise<void>((resolve) => (reached = resolve));
    vi.spyOn(loader, 'loadDirectory').mockImplementationOnce(() => {
      reached();
      return new Promise(() => undefined);
    });

    const replacing = replacer.replace('example-tracker', plugin('1.1.0'), incoming('1.1.0'));
    const settled = expect(replacing).rejects.toMatchObject({ code: 'timed-out' });
    await loading;
    await vi.advanceTimersByTimeAsync(PLUGIN_ACTIVATE_TIMEOUT_MS);
    await settled;

    vi.useRealTimers();
    await expect(live()).resolves.toBe(plugin('1.0.0'));
  });

  /** Restoring is replacing with the kept file, so the version it replaces becomes the backup and the restore can be undone. */
  it('swaps the live file and the backup when the kept file is put back', async () => {
    await replacer.replace('example-tracker', plugin('1.1.0'), incoming('1.1.0'));
    const saved = await backups.saved('example-tracker');

    await replacer.replace('example-tracker', saved!.source, incoming('1.0.0'));

    await expect(live()).resolves.toBe(plugin('1.0.0'));
    await expect(backups.saved('example-tracker')).resolves.toMatchObject({ meta: { version: '1.1.0' } });
  });

  /** A crash between writing the new file and loading it leaves the outgoing one parked; the next boot keeps it. */
  it('keeps a parked file as the backup after a restart cut a replacement short', async () => {
    const outgoing = { entry: 'index.mjs' as const, source: plugin('1.0.0') };
    await backups.park('example-tracker', outgoing, { type: 'example-tracker', label: 'Example Tracker', version: '1.0.0' });
    await writeFile(join(appDataPath, 'plugins', 'indexers', 'example-tracker', 'index.mjs'), plugin('2.0.0'));

    await expect(backups.recover()).resolves.toBe(1);

    await expect(backups.saved('example-tracker')).resolves.toMatchObject({ meta: { version: '1.0.0' } });
  });

  it('drops a parked file that matches the live one, which only a rollback leaves', async () => {
    await backups.park('example-tracker', { entry: 'index.mjs', source: plugin('1.0.0') }, { type: 'example-tracker', label: 'Example Tracker' });

    await expect(backups.recover()).resolves.toBe(0);
    await expect(backups.saved('example-tracker')).resolves.toBeNull();
  });

  it('removes the folder of a first install that will not load', async () => {
    vi.spyOn(loader, 'loadDirectory').mockRejectedValueOnce(new Error('broken on import'));

    await expect(replacer.replace('second-tracker', plugin('1.0.0'), { ...incoming('1.0.0'), type: 'second-tracker' })).rejects.toMatchObject({
      code: 'load-failed',
    });
    await expect(readFile(join(appDataPath, 'plugins', 'indexers', 'second-tracker', 'index.mjs'), 'utf8')).rejects.toThrow();
  });

  it('refuses a folder name that would leave the plugin directory', () => {
    for (const name of ['../outside', '.previous', 'a/b', '']) expect(() => backups.folder(name)).toThrow();
  });

  it('lists no backup whose file is already the one live', async () => {
    await mkdir(join(appDataPath, 'plugins', 'indexers', 'example-tracker', '.previous'), { recursive: true });
    await backups.park('example-tracker', { entry: 'index.mjs', source: plugin('1.0.0') }, { type: 'example-tracker', label: 'Example Tracker' });
    await backups.promote('example-tracker');

    await expect(backups.list()).resolves.toEqual([]);
  });
});
