import { BadRequestException } from '@nestjs/common';

import { safeFetch } from './safe-fetch';

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export class TooManyRedirectsException extends BadRequestException {
  constructor() {
    super('Too many image redirects');
  }
}

export interface RemoteImageOptions {
  /** One deadline for all redirects and for reading the picture. */
  timeoutMs: number;
  maxRedirects: number;
  headers: Record<string, string>;
  /** Says whether this address may be private. Asked again for every redirect. */
  mayBePrivate?: (url: string) => boolean;
}

/**
 * Requests a picture whose address came from outside. Every redirect is checked like the first
 * address, and the connection goes to the address that was checked. No network profile is used: a
 * picture address can point to any site, and some sites must not be reached through a proxy.
 * The body of a refusal is already closed.
 */
export async function requestRemoteImage(rawUrl: string, options: RemoteImageOptions): Promise<Response> {
  const signal = AbortSignal.timeout(options.timeoutMs);
  let url = rawUrl;
  for (let redirects = 0; ; redirects++) {
    const allowPrivate = options.mayBePrivate?.(url) ?? false;
    const response = await safeFetch(
      url,
      { redirect: 'manual', signal, headers: options.headers },
      { allowPrivate, blockLinkLocal: allowPrivate, profile: null, pinResolvedAddress: true },
    );
    if (response.ok) return response;

    await response.body?.cancel();
    if (!REDIRECT_STATUSES.has(response.status)) return response;
    if (redirects >= options.maxRedirects) throw new TooManyRedirectsException();
    const location = response.headers.get('location');
    if (!location) throw new BadRequestException('Image redirect is missing location');
    if (!URL.canParse(location, url)) throw new BadRequestException('Image redirect URL is invalid');
    url = new URL(location, url).href;
  }
}
