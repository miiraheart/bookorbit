function gateway(config) {
  return String(config.baseUrl || 'http://aa-gateway:8090').replace(/\/+$/, '');
}

function safeFileName(text) {
  return String(text || 'book').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150) || 'book';
}

function words(text) {
  return new Set(
    String(text || '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean),
  );
}

function sameWords(a, b) {
  const [left, right] = [words(a), words(b)];
  if (!left.size || !right.size) return false;
  const [small, large] = left.size <= right.size ? [left, right] : [right, left];
  return [...small].every((word) => large.has(word));
}

function titleAndAuthor(release, query) {
  const swapped =
    query.author &&
    sameWords(release.title, query.author) &&
    sameWords(release.author, query.title) &&
    !sameWords(release.title, query.title);
  return swapped ? { title: release.author, author: release.title } : { title: release.title, author: release.author };
}

async function askGateway(url, host, init = {}) {
  const response = await host.fetch(url, { ...init, headers: { Accept: 'application/json', ...(init.headers || {}) } });
  const body = await response.json().catch(() => ({}));
  if (response.status === 503) throw host.fail('unreachable', `IRC: ${body.error || 'not reachable right now'}`);
  if (!response.ok) throw host.fail('error', `IRC: ${body.error || `status ${response.status}`}`);
  return body;
}

export default {
  apiVersion: 1,
  version: '1.0.0',
  type: 'irc-highway',
  label: 'IRC (irchighway #ebooks)',
  requiresCredential: false,
  mediaKinds: ['ebook'],
  supportsIsbnSearch: false,
  usesCategories: false,
  seedsBack: false,
  defaultBaseUrl: 'http://aa-gateway:8090',
  baseUrlHint: 'Address of the aa-gateway service. It searches irchighway #ebooks through the search bot and receives the file over DCC.',
  settingsFields: [],

  async search(query, config, host) {
    const params = new URLSearchParams({ q: host.buildSearchText(query), type: 'ebook' });
    const body = await askGateway(`${gateway(config)}/irc/search?${params}`, host);
    const releases = (body.releases || []).map((release) => {
      const { title, author } = titleAndAuthor(release, query);
      return {
        guid: release.id,
        title: [author, title].filter(Boolean).join(' - ') + ` [${release.format}]`,
        bookTitle: title,
        author: author || undefined,
        format: release.format,
        sizeBytes: release.size_bytes ?? null,
        seeders: null,
        leechers: null,
      };
    });
    host.logger.log(`IRC search returned ${releases.length} results in ${body.seconds}s`);
    return releases.slice(0, query.limit || 100);
  },

  async resolveFile(release, config, host) {
    const format = release.format || 'epub';
    const body = await askGateway(`${gateway(config)}/irc/fetch`, host, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: release.guid, format }),
    });
    return {
      url: `${gateway(config)}${body.url}`,
      fileName: `${safeFileName(release.bookTitle || release.title)}.${format}`,
      sizeBytes: release.sizeBytes ?? null,
      format,
    };
  },

  async test(config, host) {
    try {
      const response = await host.fetch(`${gateway(config)}/health`, { headers: { Accept: 'application/json' } });
      if (!response.ok) return { success: false, error: `aa-gateway answered ${response.status}` };
      return { success: true, indexerName: 'IRC (irchighway #ebooks)' };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  },
};
