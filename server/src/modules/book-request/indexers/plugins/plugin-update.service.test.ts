import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IndexerPlugin, PluginUpdateManifest } from '@bookorbit/plugin-api';

import { safeFetch } from '../../../../common/utils/safe-fetch';
import { PluginIndexerAdapter } from './plugin-host';
import { compareVersions, PluginUpdateService } from './plugin-update.service';

vi.mock('../../../../common/utils/safe-fetch', () => ({ safeFetch: vi.fn() }));

const MANIFEST_URL = 'https://updates.example/plugin.json';
const SOURCE_URL = 'https://updates.example/index.mjs';
const operator = { id: 5, name: 'operator@example.com' };
const SOURCE = `export default { apiVersion: 1, version: '1.1.0', type: 'demo' };\n`;

describe('PluginUpdateService', () => {
  let root: string;
  let service: PluginUpdateService;
  let plugin: IndexerPlugin;
  let registry: { all: () => PluginIndexerAdapter[]; find: (type: string) => PluginIndexerAdapter | undefined };
  let loader: { root: string; directoryForType: (type: string) => string | undefined };
  let installer: { inspect: ReturnType<typeof vi.fn>; installVerifiedUpdate: ReturnType<typeof vi.fn>; runRequest: ReturnType<typeof vi.fn> };
  let runs: { execute: ReturnType<typeof vi.fn>; recordFailure: ReturnType<typeof vi.fn>; outcomes: Array<{ cancelled?: boolean }> };
  let manifest: PluginUpdateManifest;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'bookorbit-plugin-update-'));
    await mkdir(join(root, 'demo'));
    await writeFile(join(root, 'demo', 'index.mjs'), `export default { version: '1.0.0' };\n`);

    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const publicJwk = publicKey.export({ format: 'jwk' });
    plugin = {
      apiVersion: 1,
      version: '1.0.0',
      type: 'demo',
      label: 'Demo',
      requiresCredential: false,
      credentialKind: null,
      mediaKinds: ['ebook'],
      usesCategories: false,
      seedsBack: false,
      update: { manifestUrl: MANIFEST_URL, ed25519PublicKey: publicJwk.x! },
      search: vi.fn(),
      test: vi.fn(),
      resolveFile: vi.fn(),
    };
    manifest = {
      schemaVersion: 1,
      type: 'demo',
      version: '1.1.0',
      sourceUrl: SOURCE_URL,
      sha256: await digest(SOURCE),
      signature: sign(null, Buffer.from(SOURCE), privateKey).toString('base64'),
    };

    const adapter = new PluginIndexerAdapter(plugin, {} as never);
    registry = { all: () => [adapter], find: (type: string) => (type === 'demo' ? adapter : undefined) };
    loader = { root, directoryForType: (type: string) => (type === 'demo' ? 'demo' : undefined) };
    installer = {
      inspect: vi.fn().mockResolvedValue({
        type: 'demo',
        label: 'Demo',
        version: '1.1.0',
        requiresCredential: false,
        credentialKind: null,
        mediaKinds: ['ebook'],
        usesCategories: false,
        seedsBack: false,
        settingsFields: [],
        source: SOURCE,
        replaces: true,
      }),
      installVerifiedUpdate: vi.fn().mockResolvedValue({ type: 'demo', label: 'Demo', version: '1.1.0', fromVersion: '1.0.0' }),
      runRequest: vi.fn((kind: string, inspection: { type: string }, directory: string, _source: unknown, requester: { id: number | null }) => ({
        kind,
        pluginType: inspection.type,
        directory,
        requestedByUserId: requester.id,
      })),
    };
    const outcomes: Array<{ cancelled?: boolean }> = [];
    runs = {
      outcomes,
      execute: vi.fn(async (_request: unknown, work: (run: { id: number }) => Promise<{ result: unknown; cancelled?: boolean }>) => {
        const outcome = await work({ id: 3 });
        outcomes.push(outcome);
        return { run: { id: 3 }, result: outcome.result };
      }),
      recordFailure: vi.fn().mockResolvedValue(undefined),
    };
    service = new PluginUpdateService(registry as never, loader as never, installer as never, runs as never);
    vi.mocked(safeFetch).mockReset();
    vi.mocked(safeFetch).mockImplementation((url) => {
      if (url === MANIFEST_URL) return Promise.resolve(new Response(JSON.stringify(manifest), { headers: { ETag: '"one"' } }));
      if (url === SOURCE_URL) return Promise.resolve(new Response(SOURCE));
      return Promise.reject(new Error(`unexpected URL ${url}`));
    });
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('checks one small signed manifest and reports a newer version', async () => {
    await expect(service.checkOne('demo')).resolves.toMatchObject({
      type: 'demo',
      currentVersion: '1.0.0',
      latestVersion: '1.1.0',
      state: 'available',
      autoUpdate: false,
    });
    expect(safeFetch).toHaveBeenCalledTimes(1);
  });

  it('revalidates a cached manifest with its ETag', async () => {
    await service.checkOne('demo');
    vi.mocked(safeFetch).mockResolvedValueOnce(new Response(null, { status: 304 }));

    await expect(service.checkOne('demo')).resolves.toMatchObject({ state: 'available', latestVersion: '1.1.0' });
    expect(safeFetch).toHaveBeenLastCalledWith(
      MANIFEST_URL,
      expect.objectContaining({ headers: expect.objectContaining({ 'If-None-Match': '"one"' }) }),
      { pinResolvedAddress: true },
    );
  });

  it('stops after the configured number of redirects', async () => {
    vi.mocked(safeFetch).mockResolvedValue(new Response(null, { status: 302, headers: { Location: '/again' } }));

    await expect(service.checkOne('demo')).resolves.toMatchObject({ state: 'failed', error: expect.stringContaining('redirected') });
    expect(safeFetch).toHaveBeenCalledTimes(4);
  });

  it('downloads, verifies and inspects source before review', async () => {
    const review = await service.inspect('demo');

    expect(review).toMatchObject({ type: 'demo', version: '1.1.0', currentVersion: '1.0.0', verified: true, sha256: manifest.sha256 });
    expect(installer.inspect).toHaveBeenCalledWith(SOURCE);
  });

  it('refuses source whose publisher signature is invalid', async () => {
    manifest.signature = Buffer.alloc(64).toString('base64');

    await expect(service.inspect('demo')).rejects.toThrow('valid publisher signature');
    expect(installer.inspect).not.toHaveBeenCalled();
  });

  it('installs immediately when signed automatic updates are enabled', async () => {
    const status = await service.setAutomatic('demo', true);

    expect(installer.installVerifiedUpdate).toHaveBeenCalledWith(SOURCE, 'demo');
    expect(runs.execute).toHaveBeenCalledWith(expect.objectContaining({ kind: 'auto-update', requestedByUserId: null }), expect.any(Function));
    expect(status).toMatchObject({ state: 'current', currentVersion: '1.1.0', autoUpdate: true });
  });

  /** A restore switches automatic updates off; an automatic run that waited behind it must not undo it. */
  it('ends an automatic update cancelled when automatic updates were switched off while it waited', async () => {
    await service.setAutomatic('demo', false);
    installer.installVerifiedUpdate.mockClear();

    await service.apply('demo', undefined, { id: null, name: 'system:auto-update' });

    expect(runs.outcomes.at(-1)).toMatchObject({ cancelled: true });
    expect(installer.installVerifiedUpdate).not.toHaveBeenCalled();
  });

  it('records a failed automatic check as a failed run, so nobody has to be watching', async () => {
    await service.setAutomatic('demo', true);
    vi.mocked(safeFetch).mockRejectedValue(new Error('network down'));

    await service.refreshAll(true, true);

    expect(runs.recordFailure).toHaveBeenCalledWith(expect.objectContaining({ kind: 'auto-update', pluginType: 'demo' }), 'check-failed');
  });

  it('switches automatic updates off for a restore and says whether they were on', async () => {
    await service.setAutomatic('demo', true);

    await expect(service.disableAutomatic('demo')).resolves.toBe(true);
    await expect(service.disableAutomatic('demo')).resolves.toBe(false);
    await expect(service.list()).resolves.toEqual([expect.objectContaining({ type: 'demo', autoUpdate: false })]);
  });

  it('keeps automatic-update consent across service instances', async () => {
    await service.setAutomatic('demo', true);
    const restarted = new PluginUpdateService(registry as never, loader as never, installer as never, runs as never);

    await expect(restarted.list()).resolves.toEqual([expect.objectContaining({ type: 'demo', autoUpdate: true })]);
  });

  it('checks and installs the latest published update in one call', async () => {
    const status = await service.checkAndInstall('demo', operator);

    expect(installer.installVerifiedUpdate).toHaveBeenCalledWith(SOURCE, 'demo');
    expect(runs.execute).toHaveBeenCalledWith(expect.objectContaining({ kind: 'update', requestedByUserId: 5 }), expect.any(Function));
    expect(status).toMatchObject({ state: 'current', currentVersion: '1.1.0', latestVersion: '1.1.0' });
  });

  it('installs nothing when the check finds no newer version', async () => {
    manifest.version = '1.0.0';

    await expect(service.checkAndInstall('demo', operator)).resolves.toMatchObject({ state: 'custom', latestVersion: '1.0.0' });
    expect(installer.installVerifiedUpdate).not.toHaveBeenCalled();
  });

  it('reports a failed check instead of installing', async () => {
    vi.mocked(safeFetch).mockRejectedValue(new Error('network down'));

    await expect(service.checkAndInstall('demo', operator)).resolves.toMatchObject({ state: 'failed', error: 'network down' });
    expect(installer.installVerifiedUpdate).not.toHaveBeenCalled();
  });

  it('requires the reviewed digest when a person confirms an update', async () => {
    await expect(service.apply('demo', '0'.repeat(64), operator)).rejects.toThrow('changed after it was reviewed');
    expect(installer.installVerifiedUpdate).not.toHaveBeenCalled();
  });
});

describe('compareVersions', () => {
  it.each([
    ['1.0.0', '1.0.0-beta', 1],
    ['1.0.0-beta.2', '1.0.0-beta.11', -1],
    ['1.0.0-1', '1.0.0-alpha', -1],
    ['1.0.0-alpha', '1.0.0-alpha.1', -1],
    ['2.0.0+first', '2.0.0+second', 0],
  ])('orders %s against %s', (left, right, expected) => {
    expect(compareVersions(left, right)).toBe(expected);
  });
});

async function digest(source: string): Promise<string> {
  const { createHash } = await import('node:crypto');
  return createHash('sha256').update(source).digest('hex');
}
