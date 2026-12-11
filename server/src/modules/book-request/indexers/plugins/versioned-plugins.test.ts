import { join } from 'path';
import { pathToFileURL } from 'url';
import { describe, expect, it, vi } from 'vitest';
import type { IndexerPlugin, PluginHost, PluginIndexerConfig, PluginReleaseQuery } from '@bookorbit/plugin-api';

const PLUGIN_ROOT = join(__dirname, '../../../../../../plugins/indexers');

async function loadPlugin(name: string): Promise<IndexerPlugin> {
  const module = (await import(pathToFileURL(join(PLUGIN_ROOT, name, 'index.mjs')).href)) as { default: IndexerPlugin };
  return module.default;
}

function host(body: unknown): PluginHost {
  return {
    fetch: vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }))),
    logger: { log: vi.fn(), warn: vi.fn() },
    buildSearchText: (query: PluginReleaseQuery) => [query.title, query.author].filter(Boolean).join(' '),
    saveCredential: vi.fn(() => Promise.resolve()),
    fail: (failure, message) => Object.assign(new Error(message), { failure }),
  };
}

const config: PluginIndexerConfig = {
  id: 1,
  name: 'Source',
  baseUrl: 'https://source.example',
  credential: 'test-session',
  allowPrivateAddress: false,
  categories: { ebook: [], audiobook: [] },
  settings: { vipAccount: true },
};

function query(mediaKind: 'audiobook' | 'ebook'): PluginReleaseQuery {
  return { title: 'Iron Flame', author: 'Rebecca Yarros', isbn13: null, isbn13s: [], mediaKind, language: 'en', limit: 50 };
}

/**
 * Rows shaped like MyAnonamouse's search JSON as this plugin already reads it: names are JSON
 * strings keyed by id, file types a space-separated list. `tags` is the free-text tag line.
 */
const MAM_ROWS = [
  {
    id: 1001,
    title: 'Iron Flame (Part 1 of 2) (Dramatized Adaptation)',
    author_info: '{"1":"Rebecca Yarros"}',
    narrator_info: '{"7":"Gabriel Michael","8":"Torian Brackett","9":"full cast"}',
    filetype: 'mp3 m4b',
    lang_code: 'ENG',
    size: '1.2 GiB',
    numfiles: 3,
    seeders: 40,
    leechers: 1,
    times_completed: 300,
    free: 0,
    tags: 'GraphicAudio | Full Cast | Unabridged',
    added: '2026-01-02 10:00:00',
  },
  {
    id: 1002,
    title: 'Iron Flame',
    author_info: '{"1":"Rebecca Yarros"}',
    narrator_info: '{"3":"Rebecca Soler","4":"Teddy Hamilton"}',
    filetype: 'm4b',
    lang_code: 'ENG',
    size: '900 MiB',
    numfiles: 2,
    seeders: 80,
    leechers: 0,
    times_completed: 900,
    free: 1,
    added: '2023-11-07 08:00:00',
  },
];

describe('myanonamouse plugin', () => {
  it('states readers, production, abridgement, publisher, tags and every file type', async () => {
    const plugin = await loadPlugin('myanonamouse');
    const [graphic, plain] = await plugin.search(query('audiobook'), config, host({ data: MAM_ROWS }), new AbortController().signal);

    expect(plugin.version).toBe('1.1.1');
    expect(plugin.update).toBeUndefined();
    expect(graphic).toMatchObject({
      narrators: ['Gabriel Michael', 'Torian Brackett', 'full cast'],
      dramatized: true,
      abridged: false,
      publisher: 'GraphicAudio',
      tags: ['GraphicAudio', 'Full Cast', 'Unabridged'],
      format: 'm4b mp3',
    });
    expect(plain).toMatchObject({ narrators: ['Rebecca Soler', 'Teddy Hamilton'], format: 'm4b', freeleech: true });
    expect(plain.dramatized).toBeUndefined();
    expect(plain.publisher).toBeUndefined();
    expect(plain.abridged).toBeUndefined();
    expect(plain.title).toBe('Rebecca Yarros - Iron Flame (read by Rebecca Soler, Teddy Hamilton) [m4b] [FL]');
  });

  it('lets a title saying abridged win over a description saying unabridged, and settles nothing on mixed tags', async () => {
    const plugin = await loadPlugin('myanonamouse');
    const rows = [
      { ...MAM_ROWS[1], id: 2001, title: 'Iron Flame (Abridged)', description: 'The unabridged edition is also available.', tags: '' },
      { ...MAM_ROWS[1], id: 2002, title: 'Iron Flame', description: 'Abridged and unabridged editions exist.', tags: '' },
      { ...MAM_ROWS[1], id: 2003, title: 'Iron Flame', description: '', tags: 'Unabridged | Fantasy' },
      { ...MAM_ROWS[1], id: 2004, title: 'Iron Flame (Unabridged)', description: 'Not the abridged one.', tags: '' },
    ];
    const releases = await plugin.search(query('audiobook'), config, host({ data: rows }), new AbortController().signal);

    expect(releases.map((release) => release.abridged)).toEqual([true, undefined, false, false]);
  });

  it('records an audiobook under its audio format, keeping every file type in the list', async () => {
    const plugin = await loadPlugin('myanonamouse');
    const [audio] = await plugin.search(
      query('audiobook'),
      config,
      host({ data: [{ ...MAM_ROWS[1], filetype: 'm4b pdf' }] }),
      new AbortController().signal,
    );
    const [ebook] = await plugin.search(
      query('ebook'),
      config,
      host({ data: [{ ...MAM_ROWS[1], filetype: 'pdf m4b epub' }] }),
      new AbortController().signal,
    );

    expect(audio.format).toBe('m4b pdf');
    expect(audio.title).toContain('[m4b]');
    expect(ebook.format).toBe('epub pdf m4b');
  });

  it('names no readers on an ebook', async () => {
    const plugin = await loadPlugin('myanonamouse');
    const [ebook] = await plugin.search(query('ebook'), config, host({ data: [{ ...MAM_ROWS[1], filetype: 'epub' }] }), new AbortController().signal);
    expect(ebook.narrators).toBeUndefined();
  });
});

describe('audiobookbay plugin', () => {
  it('states the bitrate the post lists as audio, and leaves an unreadable one out', async () => {
    const plugin = await loadPlugin('audiobookbay');
    const posts = [
      { title: 'Iron Flame - Rebecca Yarros', link: 'https://abb.example/a', format: 'M4B', bitrate: '64 Kbps', size: '700 MB', language: 'English' },
      { title: 'Iron Flame - Rebecca Yarros', link: 'https://abb.example/b', format: 'MP3', bitrate: 'VBR', size: '600 MB', language: 'English' },
    ];
    const [stated, unstated] = await plugin.search(
      query('audiobook'),
      { ...config, credential: null },
      host({ results: posts }),
      new AbortController().signal,
    );

    expect(plugin.version).toBe('3.1.0');
    expect(stated.audio).toEqual({
      bitrateKbps: 64,
      bitrateMode: null,
      channels: null,
      samplingRateHz: null,
      durationSeconds: null,
      chapterCount: null,
    });
    expect(unstated.audio).toBeUndefined();
  });
});

describe('every versioned plugin', () => {
  it.each(['myanonamouse', 'audiobookbay', 'annas-archive', 'irc-highway'])(
    '%s declares no update channel, so no catalogue update replaces it',
    async (name) => {
      const plugin = await loadPlugin(name);
      expect(plugin.apiVersion).toBe(1);
      expect(plugin.type).toBe(name);
      expect(plugin.update).toBeUndefined();
    },
  );
});
