const MAM_SITE = 'https://www.myanonamouse.net';
const EBOOKS = 14;
const AUDIOBOOKS = 13;
const SEED_TIME_MINUTES = 72 * 60;
const SIZE_UNITS = { B: 1, KIB: 1024, MIB: 1024 ** 2, GIB: 1024 ** 3, KB: 1000, MB: 1000 ** 2, GB: 1000 ** 3 };
const LANGUAGES = { ENG: 'en', FRE: 'fr', GER: 'de', SPA: 'es', ITA: 'it', DUT: 'nl', POR: 'pt', RUS: 'ru', JPN: 'ja', SWE: 'sv' };
const PREFERRED_FORMATS = {
  ebook: ['epub', 'azw3', 'mobi', 'pdf', 'cbz', 'cbr'],
  audiobook: ['m4b', 'mp3', 'flac', 'm4a', 'ogg', 'opus', 'aac'],
};

function trimSlash(url) {
  return String(url || '').replace(/\/+$/, '');
}

function cookie(config) {
  const value = String(config.credential || '').trim();
  return value.startsWith('mam_id=') ? value : `mam_id=${value}`;
}

function parseSize(text) {
  const match = /^([\d.]+)\s*([KMG]i?B|B)$/i.exec(String(text || '').trim());
  if (!match) return null;
  return Math.round(Number(match[1]) * SIZE_UNITS[match[2].toUpperCase()]);
}

function names(json) {
  try {
    return Object.values(JSON.parse(json || '{}')).filter(Boolean);
  } catch {
    return [];
  }
}

function fileTypes(filetype) {
  return [...new Set(String(filetype || '').toLowerCase().split(/[\s,]+/).filter(Boolean))];
}

// The format the release is recorded under is one of the requested medium's: an audiobook shipped
// with a PDF booklet is an M4B release, not a PDF one. The other types still travel in the list.
function pickFormat(types, mediaKind) {
  return PREFERRED_FORMATS[mediaKind].find((format) => types.includes(format)) ?? types[0];
}

function tagList(tags) {
  return [...new Set(String(tags || '').split(/\s*[|,;]\s*/).map((tag) => tag.trim()).filter(Boolean))].slice(0, 30);
}

const ABRIDGED = /\babridged\b/i;
const UNABRIDGED = /\bunabridged\b/i;

// What the release says about abridgement. The title is the release's own name, so "(Abridged)"
// there wins over anything else; tags and description that say both settle nothing.
function abridgement(row) {
  const title = typeof row.title === 'string' ? row.title : '';
  if (ABRIDGED.test(title)) return true;
  if (UNABRIDGED.test(title)) return false;
  const rest = [row.tags, row.description].filter((value) => typeof value === 'string').join(' ');
  const saysAbridged = ABRIDGED.test(rest);
  const saysUnabridged = UNABRIDGED.test(rest);
  if (saysAbridged === saysUnabridged) return undefined;
  return saysAbridged;
}

function edition(row) {
  const text = [row.tags, row.title, row.description].filter((value) => typeof value === 'string').join(' ');
  const graphicAudio = /graphic\s*audio/i.test(text);
  const dramatized = graphicAudio || /\b(?:dramati[sz](?:ed|ation)|full[\s-]+cast|audio\s+drama|radio\s+drama)\b/i.test(text);
  const abridged = abridgement(row);
  const publisher = typeof row.publisher === 'string' && row.publisher.trim() ? row.publisher.trim() : graphicAudio ? 'GraphicAudio' : undefined;
  return { dramatized, abridged, publisher };
}

function freeleechKind(row, config) {
  if (Number(row.personal_freeleech) === 1) return 'Personal FL';
  if (Number(row.free) === 1) return 'FL';
  if (Number(row.fl_vip) === 1 && config.settings?.vipAccount !== false) return 'VIP FL';
  return null;
}

function toCandidate(row, mediaKind, config) {
  const authors = names(row.author_info);
  const narrators = names(row.narrator_info);
  const types = fileTypes(row.filetype);
  const format = pickFormat(types, mediaKind);
  const facts = edition(row);
  const sourceTags = tagList(row.tags);
  const free = freeleechKind(row, config);
  const author = authors.join(', ') || undefined;
  const tags = [format, free, Number(row.my_snatched) === 1 ? 'snatched' : null].filter(Boolean);
  const narration = mediaKind === 'audiobook' && narrators.length ? ` (read by ${narrators.slice(0, 2).join(', ')})` : '';

  return {
    guid: `mam-${row.id}`,
    title: `${[author, row.title].filter(Boolean).join(' - ')}${narration}${tags.length ? ` [${tags.join('] [')}]` : ''}`,
    bookTitle: row.title,
    author,
    format: [format, ...types.filter((type) => type !== format)].join(' ') || undefined,
    language: LANGUAGES[String(row.lang_code || '').toUpperCase()],
    narrators: mediaKind === 'audiobook' ? narrators : undefined,
    dramatized: facts.dramatized || undefined,
    abridged: facts.abridged,
    publisher: facts.publisher,
    tags: sourceTags.length ? sourceTags : undefined,
    infoUrl: `${MAM_SITE}/t/${row.id}`,
    sizeBytes: parseSize(row.size),
    seeders: Number(row.seeders) || 0,
    leechers: Number(row.leechers) || 0,
    grabs: row.times_completed != null && row.times_completed !== '' && Number.isFinite(Number(row.times_completed)) ? Number(row.times_completed) : null,
    freeleech: free !== null,
    alreadyGrabbed: Number(row.my_snatched) === 1,
    fileCount: Number(row.numfiles) || undefined,
    seedTimeMinutes: SEED_TIME_MINUTES,
    publishedAt: row.added ? `${String(row.added).replace(' ', 'T')}Z` : undefined,
  };
}

async function mam(path, init, config, host) {
  const response = await host.fetch(`${trimSlash(config.baseUrl)}${path}`, {
    ...init,
    headers: { Accept: 'application/json', ...init.headers, Cookie: cookie(config) },
  });
  if (response.status === 401 || response.status === 403) {
    throw host.fail('unauthorized', 'MyAnonamouse refused the mam_id (expired, or made for another IP)');
  }
  return response;
}

async function searchMam(text, mediaKind, config, host) {
  const body = {
    tor: {
      text,
      srchIn: ['title', 'author', 'narrator', 'series', 'description', 'filenames'],
      searchType: 'all',
      searchIn: 'torrents',
      main_cat: [mediaKind === 'audiobook' ? AUDIOBOOKS : EBOOKS],
      sortType: 'seedersDesc',
      startNumber: '0',
    },
    perpage: 100,
  };
  const response = await mam('/tor/js/loadSearchJSONbasic.php', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, config, host);
  const json = await response.json().catch(() => null);
  if (!response.ok || !json) throw host.fail('error', `MyAnonamouse search answered ${response.status}`);
  if (json.error && !/nothing returned/i.test(json.error)) throw host.fail('error', `MyAnonamouse: ${json.error}`);
  return Array.isArray(json.data) ? json.data : [];
}

export default {
  apiVersion: 1,
  version: '1.1.1',
  type: 'myanonamouse',
  label: 'MyAnonamouse',
  requiresCredential: true,
  credentialKind: 'sessionId',
  mediaKinds: ['ebook', 'audiobook'],
  supportsIsbnSearch: false,
  usesCategories: false,
  seedsBack: true,
  defaultBaseUrl: 'https://www.myanonamouse.net',
  baseUrlHint: 'MAM ties the mam_id to the IP it was made from: set the network proxy to the VPN (http://gluetun:8888), the same exit Prowlarr uses. The credential is that mam_id.',
  settingsFields: [
    {
      key: 'vipAccount',
      type: 'boolean',
      label: 'VIP account',
      hint: 'VIP torrents are freeleech for VIP members, so they are marked FL.',
      default: true,
    },
  ],

  async search(query, config, host) {
    const mediaKind = query.mediaKind === 'audiobook' ? 'audiobook' : 'ebook';
    let rows = await searchMam(host.buildSearchText(query), mediaKind, config, host);
    if (rows.length === 0 && query.author) rows = await searchMam(query.title, mediaKind, config, host);

    const wanted = query.language && /^[a-z]{2}$/i.test(query.language) ? query.language.toLowerCase() : null;
    const releases = rows
      .map((row) => toCandidate(row, mediaKind, config))
      .filter((release) => !wanted || !release.language || release.language === wanted);
    host.logger.log(`MyAnonamouse: ${rows.length} torrents, ${releases.length} in the requested language`);
    return releases.slice(0, query.limit || 100);
  },

  async fetchTorrentFile(release, config, host) {
    const id = /^mam-(\d+)$/.exec(release.guid)?.[1];
    if (!id) throw host.fail('error', `Not a MyAnonamouse release: ${release.guid}`);
    const response = await mam(`/tor/download.php?tid=${id}`, { method: 'GET', headers: { Accept: 'application/x-bittorrent' } }, config, host);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!response.ok || bytes[0] !== 0x64) {
      throw host.fail('error', `MyAnonamouse did not return a .torrent file (status ${response.status})`);
    }
    return bytes;
  },

  async test(config, host) {
    try {
      const response = await mam('/jsonLoad.php', { method: 'GET', headers: {} }, config, host);
      const user = await response.json().catch(() => ({}));
      if (!response.ok || !user.username) return { success: false, error: `MyAnonamouse answered ${response.status} without a user` };
      return { success: true, indexerName: `MyAnonamouse (${user.classname}, ratio ${user.ratio})` };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  },
};
