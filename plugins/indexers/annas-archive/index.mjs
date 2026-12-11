const PROBE_MD5 = '73b3a60381f6705b24408dd35f1fdfc9';
const PROBE_PATH_INDEX = '9999';
const SEARCH_FORMATS = 'epub,pdf';
const SIZE_UNITS = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3 };
const DEFAULT_AA_MIRRORS = 'https://annas-archive.gl,https://annas-archive.pk,https://annas-archive.gd';

function trimSlash(url) {
  return String(url || '').replace(/\/+$/, '');
}

function listSetting(config, key, fallback) {
  const raw = config.settings?.[key];
  const list = String(typeof raw === 'string' && raw.trim() ? raw : fallback)
    .split(',')
    .map((value) => trimSlash(value.trim()))
    .filter(Boolean);
  return list.length ? list : fallback.split(',');
}

function parseSize(text) {
  const match = /^([\d.]+)\s*(B|KB|MB|GB)$/i.exec(String(text || '').trim());
  if (!match) return null;
  return Math.round(Number(match[1]) * SIZE_UNITS[match[2].toUpperCase()]);
}

function cleanAuthor(text) {
  const names = String(text || '')
    .replace(/\((?:Author|Editor|Translator)\)|\[\.\.\.\]/gi, '')
    .split(/;\s*/)
    .map((name) => name.replace(/[,;\s]+$/, '').trim())
    .filter(Boolean);
  return [...new Set(names)].join(', ') || undefined;
}

function safeFileName(text) {
  return String(text || 'book').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150) || 'book';
}

function wantedLanguage(query) {
  return query.language && /^[a-z]{2}$/i.test(query.language) ? query.language.toLowerCase() : null;
}

function releaseLanguage(text, wanted) {
  const codes = String(text || '')
    .split(',')
    .map((code) => code.trim().toLowerCase())
    .filter((code) => /^[a-z]{2,3}$/.test(code));
  return wanted && codes.includes(wanted) ? wanted : codes[0];
}

function toCandidate(release, mirror, wanted) {
  const title = release.title || 'Unknown';
  const author = cleanAuthor(release.author);
  const format = release.format ? String(release.format).toLowerCase() : undefined;
  return {
    guid: release.md5.toLowerCase(),
    title: [author, title].filter(Boolean).join(' - ') + (format ? ` [${format}]` : ''),
    bookTitle: title,
    author,
    format,
    language: releaseLanguage(release.language, wanted),
    infoUrl: `${mirror}/md5/${release.md5}`,
    sizeBytes: parseSize(release.size),
    seeders: null,
    leechers: null,
    grabs: Number.isFinite(release.downloads) ? release.downloads : null,
    publishedAt: /^\d{4}$/.test(String(release.year || '')) ? `${release.year}-01-01T00:00:00Z` : undefined,
    publishedPrecision: /^\d{4}$/.test(String(release.year || '')) ? 'year' : undefined,
  };
}

async function searchAnna(query, config, host) {
  const params = new URLSearchParams({ q: host.buildSearchText(query), ext: SEARCH_FORMATS });
  const language = wantedLanguage(query);
  if (language) params.set('lang', language);

  const response = await host.fetch(`${trimSlash(config.baseUrl)}/search?${params}`, {
    headers: { Accept: 'application/json' },
  });
  const body = await response.json().catch(() => ({}));
  if (response.status === 503) throw host.fail('unreachable', `Anna's Archive search: ${body.error || 'unavailable'}`);
  if (!response.ok || !Array.isArray(body.releases)) {
    throw host.fail('error', `Anna's Archive search: ${body.error || `status ${response.status}`}`);
  }
  const fallback = language && body.releases.length && body.language === null ? ', without the language filter' : '';
  host.logger.log(`Anna's Archive search returned ${body.releases.length} results in ${body.seconds}s${fallback}`);

  const mirror = listSetting(config, 'aaMirrors', DEFAULT_AA_MIRRORS)[0];
  return body.releases
    .filter((release) => /^[a-f0-9]{32}$/i.test(release.md5 || ''))
    .map((release) => toCandidate(release, mirror, language));
}

async function askAnna(md5, config, host, extra = '') {
  if (!config.credential) throw host.fail('unauthorized', "No Anna's Archive member key is set");
  let lastError = null;
  for (const base of listSetting(config, 'aaMirrors', DEFAULT_AA_MIRRORS)) {
    try {
      const url = `${base}/dyn/api/fast_download.json?md5=${encodeURIComponent(md5)}&key=${encodeURIComponent(config.credential)}${extra}`;
      const response = await host.fetch(url, { headers: { Accept: 'application/json' } });
      const body = await response.json().catch(() => ({}));
      return { status: response.status, body };
    } catch (error) {
      lastError = error;
      host.logger.warn(`Anna's Archive mirror ${base} failed, trying the next one`);
    }
  }
  throw lastError ?? host.fail('unreachable', "No Anna's Archive mirror answered");
}

export default {
  apiVersion: 1,
  version: '2.0.0',
  type: 'annas-archive',
  label: "Anna's Archive",
  requiresCredential: true,
  credentialKind: 'apiKey',
  mediaKinds: ['ebook'],
  supportsIsbnSearch: false,
  usesCategories: false,
  seedsBack: false,
  defaultBaseUrl: 'http://aa-gateway:8090',
  baseUrlHint: "Address of the aa-gateway service that searches Anna's Archive. The credential is your Anna's Archive member key.",
  settingsFields: [
    {
      key: 'aaMirrors',
      type: 'string',
      format: 'list',
      label: "Anna's Archive mirrors",
      hint: 'Tried in order for the member fast download link.',
      default: DEFAULT_AA_MIRRORS,
    },
  ],

  async search(query, config, host) {
    const releases = await searchAnna(query, config, host);
    return releases.slice(0, query.limit || 100);
  },

  async resolveFile(release, config, host) {
    const { status, body } = await askAnna(release.guid, config, host);
    if (status === 401) throw host.fail('unauthorized', "Anna's Archive rejected the member key");
    if (status === 429 || /no downloads left/i.test(String(body.error || ''))) {
      throw host.fail('throttled', "Anna's Archive: no fast downloads left today, the member quota is used up");
    }
    if (status === 403 && /not a member/i.test(String(body.error || ''))) {
      throw host.fail('unauthorized', "Anna's Archive: the membership for this key has expired");
    }
    if (!body.download_url) {
      const reason = String(body.error || `status ${status}`);
      throw host.fail(/limit|quota|too many/i.test(reason) ? 'throttled' : 'error', `Anna's Archive: ${reason}`);
    }
    const left = body.account_fast_download_info?.downloads_left;
    if (typeof left === 'number') host.logger.log(`Anna's Archive fast downloads left today: ${left}`);

    const format = release.format || 'epub';
    return {
      url: body.download_url,
      fileName: `${safeFileName(release.bookTitle || release.title)}.${format}`,
      sizeBytes: release.sizeBytes ?? null,
      format,
    };
  },

  async test(config, host) {
    try {
      const { status, body } = await askAnna(PROBE_MD5, config, host, `&path_index=${PROBE_PATH_INDEX}`);
      if (status === 401) return { success: false, error: "Anna's Archive rejected the member key" };
      if (status === 403) return { success: false, error: "Anna's Archive: the membership for this key has expired" };
      if (status !== 400 || !/invalid domain_index or path_index/i.test(String(body.error || ''))) {
        return { success: false, error: `Anna's Archive answered ${status}: ${body.error || 'unexpected reply'} (membership check inconclusive)` };
      }
      const health = await host.fetch(`${trimSlash(config.baseUrl)}/health`, { headers: { Accept: 'application/json' } });
      const state = await health.json().catch(() => ({}));
      if (!health.ok || !state.ready) {
        return { success: false, error: 'aa-gateway is not ready yet (it needs about 20s after a restart)' };
      }
      return { success: true, indexerName: "Anna's Archive" };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  },
};
