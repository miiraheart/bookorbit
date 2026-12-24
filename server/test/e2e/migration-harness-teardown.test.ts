import { spawn } from 'child_process';
import { EventEmitter } from 'events';
import { existsSync } from 'fs';
import { mkdtemp, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import { closeE2EContext } from './app-harness';
import { reclaimOwnership } from './docker-ownership';
import {
  closeMigrationAudiobookshelfE2EContext,
  createMigrationAudiobookshelfE2EContext,
  type MigrationAudiobookshelfE2EContext,
} from './migration-audiobookshelf/migration-audiobookshelf-harness';
import { createMigrationCalibreWebAutomatedE2EContext } from './migration-calibre-web-automated/migration-calibre-web-automated-harness';

vi.mock('child_process', () => ({ spawn: vi.fn() }));
vi.mock('./app-harness', () => ({ closeE2EContext: vi.fn(), createE2EContext: vi.fn(), waitForCondition: vi.fn() }));
vi.mock('./docker-ownership', () => ({ reclaimOwnership: vi.fn() }));

function exitingChild(code: number) {
  const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
  setImmediate(() => child.emit('exit', code));
  return child;
}

async function fixtureWithFile(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'bookorbit-migration-teardown-'));
  await writeFile(join(root, 'left-by-the-container'), 'x');
  return root;
}

describe('migration harness teardown', () => {
  beforeEach(() => {
    vi.mocked(spawn)
      .mockReset()
      .mockImplementation(() => exitingChild(1) as never);
    vi.mocked(closeE2EContext).mockReset().mockResolvedValue(undefined);
    vi.mocked(reclaimOwnership).mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function audiobookshelfContext(fixtureRoot: string): MigrationAudiobookshelfE2EContext {
    return {
      fixtureRoot,
      envSnapshot: { appDataPath: 'before', migrationEncryptionKey: 'before', migrationImportRoot: 'before' },
      audiobookshelf: { baseUrl: '', containerName: 'abs-test', image: 'abs-test-image', port: 0, rootToken: '' },
    } as unknown as MigrationAudiobookshelfE2EContext;
  }

  it('still removes the Audiobookshelf fixture and restores the environment when taking the files back fails', async () => {
    const fixtureRoot = await fixtureWithFile();
    vi.stubEnv('APP_DATA_PATH', 'during');
    vi.mocked(reclaimOwnership).mockRejectedValue(new Error('reclaim failed'));

    await expect(closeMigrationAudiobookshelfE2EContext(audiobookshelfContext(fixtureRoot))).rejects.toThrow('reclaim failed');

    expect(existsSync(fixtureRoot)).toBe(false);
    expect(process.env.APP_DATA_PATH).toBe('before');
  });

  it('takes the Audiobookshelf files back after the container is gone and reports the first teardown error', async () => {
    const fixtureRoot = await fixtureWithFile();
    vi.mocked(closeE2EContext).mockRejectedValue(new Error('app close failed'));
    vi.mocked(reclaimOwnership).mockRejectedValue(new Error('reclaim failed'));

    await expect(closeMigrationAudiobookshelfE2EContext(audiobookshelfContext(fixtureRoot))).rejects.toThrow('app close failed');

    expect(reclaimOwnership).toHaveBeenCalledWith('abs-test-image', fixtureRoot);
    const removeCall = vi.mocked(spawn).mock.calls.findIndex(([, args]) => Array.isArray(args) && args[0] === 'rm');
    expect(removeCall).toBeGreaterThanOrEqual(0);
    expect(vi.mocked(spawn).mock.invocationCallOrder[removeCall]).toBeLessThan(vi.mocked(reclaimOwnership).mock.invocationCallOrder[0]);
  });

  it('takes the files back before cleaning up when Audiobookshelf fails to start, and keeps the start error', async () => {
    vi.stubEnv('ABS_E2E_IMAGE', 'abs-test-image');
    vi.mocked(reclaimOwnership).mockRejectedValue(new Error('reclaim failed'));

    await expect(createMigrationAudiobookshelfE2EContext(() => Promise.resolve())).rejects.toThrow('docker failed (1)');

    expect(reclaimOwnership).toHaveBeenCalledWith('abs-test-image', expect.stringContaining('bookorbit-migration-audiobookshelf-'));
    const [, fixtureRoot] = vi.mocked(reclaimOwnership).mock.calls[0];
    expect(existsSync(fixtureRoot)).toBe(false);
  });

  it('takes the files back before cleaning up when Calibre-Web Automated fails to start, and keeps the start error', async () => {
    vi.stubEnv('CWA_E2E_IMAGE', 'cwa-test-image');
    vi.mocked(reclaimOwnership).mockRejectedValue(new Error('reclaim failed'));

    await expect(createMigrationCalibreWebAutomatedE2EContext(() => Promise.resolve())).rejects.toThrow('docker failed (1)');

    expect(reclaimOwnership).toHaveBeenCalledWith('cwa-test-image', expect.stringContaining('bookorbit-migration-cwa-'));
    const [, fixtureRoot] = vi.mocked(reclaimOwnership).mock.calls[0];
    expect(existsSync(fixtureRoot)).toBe(false);
  });
});
