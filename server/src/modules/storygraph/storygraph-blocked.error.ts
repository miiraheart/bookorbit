import { ServiceUnavailableException } from '@nestjs/common';

export const STORYGRAPH_BLOCKED_ERROR_CODE = 'STORYGRAPH_BLOCKED';

/** StoryGraph answered with Cloudflare's bot check instead of its page; nothing was read or written. */
export class StorygraphBlockedError extends ServiceUnavailableException {
  constructor(readonly retryAt: string | null) {
    super({
      message: 'StoryGraph is blocking the server (bot check)',
      errorCode: STORYGRAPH_BLOCKED_ERROR_CODE,
      ...(retryAt ? { errorMeta: { retryAt } } : {}),
    });
  }
}

/** Cloudflare marks a challenge with `cf-mitigated`; older answers only carry its interstitial page. */
export function isStorygraphChallenge(status: number, headers: Pick<Headers, 'get'> | undefined, html: string): boolean {
  if (headers?.get?.('cf-mitigated')?.toLowerCase() === 'challenge') return true;
  if (status !== 403 && status !== 503) return false;
  return /\/cdn-cgi\/challenge-platform\/|<title>\s*Just a moment\.\.\.\s*<\/title>/i.test(html);
}
