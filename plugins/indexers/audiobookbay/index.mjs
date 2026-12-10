const SIZE_UNITS = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 };
const LANGUAGE_CODES = {
  arabic: 'ar',
  catalan: 'ca',
  chinese: 'zh',
  czech: 'cs',
  danish: 'da',
  dutch: 'nl',
  english: 'en',
  finnish: 'fi',
  french: 'fr',
  german: 'de',
  greek: 'el',
  hebrew: 'he',
  hindi: 'hi',
  hungarian: 'hu',
  italian: 'it',
  japanese: 'ja',
  korean: 'ko',
  norwegian: 'no',
  polish: 'pl',
  portuguese: 'pt',
  romanian: 'ro',
  russian: 'ru',
  spanish: 'es',
  swedish: 'sv',
  turkish: 'tr',
  ukrainian: 'uk',
};
const QUERY_LIMIT = 50;

function gateway(config) {
  return String(config.baseUrl || 'http://aa-gateway:8090').replace(/\/+$/, '');
}

function parseSize(text) {
  const match = /([\d.]+)\s*([KMGT]?B)/i.exec(String(text || ''));
  return match ? Math.round(Number(match[1]) * SIZE_UNITS[match[2].toUpperCase()]) : null;
}

function parseDate(text) {
  const date = new Date(`${text} UTC`);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function fold(text) {
  return String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

function words(text, minLength = 3) {
  return fold(text).split(/[^a-z0-9]+/).filter((word) => word.length >= minLength);
}

// ABB lists its latest uploads instead of results when a query has a capital letter, and
// truncates long queries, so lowercase and cut at a word boundary.
function searchText(text) {
  const clean = fold(text).replace(/["']/g, ' ').replace(/\s+/g, ' ').trim();
  if (clean.length <= QUERY_LIMIT) return clean;
  const cut = clean.slice(0, QUERY_LIMIT + 1);
  return cut.slice(0, cut.lastIndexOf(' ')).trim() || clean.slice(0, QUERY_LIMIT);
}

// ABB answers a query it cannot match with its latest uploads; those share no words with the title.
// Very short titles ("It", "Us") have no long words, so they must appear as a whole phrase.
function matchesTitle(postTitle, title) {
  const titleWords = words(title);
  if (titleWords.length === 0) {
    const phrase = fold(title).replace(/[^a-z0-9]+/g, ' ').trim();
    return phrase.length > 0 && ` ${fold(postTitle).replace(/[^a-z0-9]+/g, ' ')} `.includes(` ${phrase} `);
  }
  const have = new Set(words(postTitle));
  return titleWords.filter((word) => have.has(word)).length >= Math.ceil(titleWords.length / 2);
}

async function askGateway(url, host) {
  const response = await host.fetch(url, { headers: { Accept: 'application/json' } });
  const body = await response.json().catch(() => ({}));
  if (response.status === 503) throw host.fail('unreachable', body.error || 'AudiobookBay is not reachable right now');
  if (!response.ok) throw host.fail('error', `AudiobookBay: ${body.error || `status ${response.status}`}`);
  return body;
}

// The gateway passes the post's bitrate line through as written: "64 Kbps", "128 kbps", "VBR".
function bitrateKbps(text) {
  const kbps = Number(/(\d{2,3})\s*k/i.exec(String(text || ''))?.[1]);
  return Number.isFinite(kbps) && kbps >= 8 && kbps <= 512 ? kbps : null;
}

function toRelease(post) {
  const [bookTitle, author] = post.title.split(/\s+-\s+/, 2);
  const format = post.format ? String(post.format).toLowerCase() : undefined;
  const details = [format, post.bitrate].filter(Boolean).join(' ');
  return {
    guid: post.link,
    title: post.title + (details ? ` [${details}]` : ''),
    bookTitle: bookTitle || post.title,
    author: author || undefined,
    format,
    language: post.languageCode,
    infoUrl: post.link,
    sizeBytes: parseSize(post.size),
    seeders: null,
    leechers: null,
    publishedAt: post.posted_date ? parseDate(post.posted_date) : undefined,
    audio: bitrateKbps(post.bitrate) === null
      ? undefined
      : { bitrateKbps: bitrateKbps(post.bitrate), bitrateMode: null, channels: null, samplingRateHz: null, durationSeconds: null, chapterCount: null },
  };
}

export default {
  apiVersion: 1,
  version: '3.1.0',
  type: 'audiobookbay',
  label: 'AudiobookBay',
  requiresCredential: false,
  mediaKinds: ['audiobook'],
  supportsIsbnSearch: false,
  usesCategories: false,
  seedsBack: false,
  defaultBaseUrl: 'http://aa-gateway:8090',
  baseUrlHint: 'Address of the aa-gateway service, which fetches AudiobookBay gently and caches it. Releases come back as magnet links.',
  settingsFields: [],

  async search(query, config, host) {
    const wanted = query.language && /^[a-z]{2}$/i.test(query.language) ? query.language.toLowerCase() : null;
    const title = query.title || host.buildSearchText(query);
    const keep = (posts) =>
      (posts || [])
        .filter((post) => post.link && post.title)
        .map((post) => ({ ...post, languageCode: LANGUAGE_CODES[String(post.language || '').toLowerCase()] }))
        .filter((post) => !wanted || !post.languageCode || post.languageCode === wanted)
        .filter((post) => matchesTitle(post.title, title));

    // Same order as Shelfmark: "title author" first, then the title alone if nothing matched.
    const queries = [...new Set([searchText(host.buildSearchText(query)), searchText(title)])].filter(Boolean);
    let kept = [];
    let seen = 0;
    for (const text of queries) {
      const body = await askGateway(`${gateway(config)}/abb/search?${new URLSearchParams({ q: text })}`, host);
      seen += (body.results || []).length;
      kept = keep(body.results);
      if (kept.length > 0) break;
    }
    host.logger.log(`AudiobookBay: ${seen} posts, ${kept.length} kept`);
    return kept.map(toRelease).slice(0, query.limit || 50);
  },

  async fetchTorrentFile(release, config, host) {
    const params = new URLSearchParams({ url: release.infoUrl || release.guid, title: release.bookTitle || release.title || '' });
    const body = await askGateway(`${gateway(config)}/abb/magnet?${params}`, host);
    return { magnet: body.magnet };
  },

  async test(config, host) {
    try {
      const response = await host.fetch(`${gateway(config)}/health`, { headers: { Accept: 'application/json' } });
      const state = await response.json().catch(() => ({}));
      if (!response.ok) return { success: false, error: `aa-gateway answered ${response.status}` };
      const abb = state.abb || {};
      if (abb.blocked_until) {
        const until = new Date(abb.blocked_until * 1000).toISOString().replace('T', ' ').slice(0, 16);
        return { success: false, error: `AudiobookBay blocked until ${until} UTC (${abb.last_error || 'no answer'})` };
      }
      return { success: true, indexerName: 'AudiobookBay' };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  },
};
