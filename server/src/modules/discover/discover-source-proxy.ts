import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

import type { DiscoverSourceKey } from '@bookorbit/types';

import { isPrivateOrLocalAddress } from '../../common/utils/ssrf.utils';
import { appleChartPath } from './discover-apple.config';
import { APPLE_ORIGIN, LIVRADDICT_ORIGIN, NOOSFERE_ORIGIN, PARIS_ORIGIN, WIKIPEDIA_FR_ORIGIN, type DiscoverOrigin } from './discover.config';
import { BNF_HOME_PATH, BNF_ORIGIN } from './discover-bnf.config';
import { googleBooksOrigin, googleBooksPath, GOOGLE_BOOKS_PUBLISHERS } from './discover-google-books.config';
import { NOOSFERE_MONTH_PATH } from './discover-noosfere.config';
import { livraddictPath, LIVRADDICT_TOPS, PARIS_PATH } from './discover-reader-lists.config';

/**
 * The sources a proxy can be set for, with the one page their "Test" asks for. Goodreads sources share one
 * host, so a proxy could not be kept to one of them: they have none.
 */
export const PROXY_SOURCES: Partial<Record<DiscoverSourceKey, { origin: (googleKey: string | null) => DiscoverOrigin; probe: string }>> = {
  'apple-fr': { origin: () => APPLE_ORIGIN, probe: appleChartPath(null) },
  'google-books': { origin: (key) => googleBooksOrigin(key ?? ''), probe: googleBooksPath(GOOGLE_BOOKS_PUBLISHERS[0].publisher) },
  noosfere: { origin: () => NOOSFERE_ORIGIN, probe: NOOSFERE_MONTH_PATH },
  livraddict: { origin: () => LIVRADDICT_ORIGIN, probe: livraddictPath(LIVRADDICT_TOPS[0].query) },
  paris: { origin: () => PARIS_ORIGIN, probe: PARIS_PATH },
  'wikipedia-prizes': { origin: () => WIKIPEDIA_FR_ORIGIN, probe: '/wiki/Prix_Utopiales' },
  'bnf-nouveautes': { origin: () => BNF_ORIGIN, probe: BNF_HOME_PATH },
};

export const canProxy = (key: DiscoverSourceKey) => PROXY_SOURCES[key] !== undefined;

/** The hosts each proxied source reaches, to its proxy: only that source's requests go through it. */
export function proxiesByHost(proxies: Partial<Record<DiscoverSourceKey, string>>): Map<string, string> {
  const hosts = new Map<string, string>();
  for (const [key, url] of Object.entries(proxies) as [DiscoverSourceKey, string][]) {
    const source = PROXY_SOURCES[key];
    if (!source || !url) continue;
    for (const host of source.origin(null).hosts) hosts.set(host, url);
  }
  return hosts;
}

/** A proxy address as the settings page may show it: any password left out. */
export function maskProxy(url: string | undefined | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.password) parsed.password = '***';
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

/**
 * Why a proxy address is refused, or null when it is fine: an http(s) URL whose host is on the app's own
 * networks (a container name, or a private address), never a public machine.
 */
export async function proxyProblem(url: string, resolve: (host: string) => Promise<string[]> = systemAddresses): Promise<string | null> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'is not a URL';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'must be an http or https address';
  if (parsed.pathname !== '/' || parsed.search || parsed.hash) return 'must be only a scheme, a host and a port';
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [host] : await resolve(host).catch(() => []);
  if (addresses.length === 0) return `host ${host} does not resolve from BookOrbit`;
  if (!addresses.every((address) => isPrivateOrLocalAddress(address)))
    return `host ${host} must be on BookOrbit's own networks (a container or a private address)`;
  return null;
}

async function systemAddresses(host: string): Promise<string[]> {
  return (await lookup(host, { all: true })).map((entry) => entry.address);
}
