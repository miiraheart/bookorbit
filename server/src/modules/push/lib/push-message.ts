import type { PushMessage } from '@bookorbit/types';

/** Real browser push services only, so a stored subscription can never point the server at an arbitrary host. */
const PUSH_SERVICE_HOST_SUFFIXES = [
  'push.apple.com',
  'fcm.googleapis.com',
  'android.googleapis.com',
  'push.services.mozilla.com',
  'notify.windows.com',
];

const TITLE_MAX_LENGTH = 120;
const BODY_MAX_LENGTH = 600;
const PATH_BASE = 'https://push-target.invalid';

export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_SERVICE_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

/** The host of an endpoint, the only part of it that is safe to log. */
export function pushEndpointHost(endpoint: string): string {
  try {
    return new URL(endpoint).hostname;
  } catch {
    return 'invalid';
  }
}

/** Keeps a notification link only when it stays on this app; anything else opens the app root. */
export function toSameOriginPath(actionUrl: string | null | undefined): string {
  if (!actionUrl) return '/';
  const trimmed = actionUrl.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) return '/';
  let url: URL;
  try {
    url = new URL(trimmed, PATH_BASE);
  } catch {
    return '/';
  }
  if (url.origin !== PATH_BASE) return '/';
  return `${url.pathname}${url.search}${url.hash}`;
}

function clip(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

export function buildPushMessage(input: { title: string; body?: string | null; actionUrl?: string | null; tag: string }): PushMessage {
  return {
    title: clip(input.title, TITLE_MAX_LENGTH),
    body: clip(input.body ?? '', BODY_MAX_LENGTH),
    url: toSameOriginPath(input.actionUrl),
    tag: input.tag,
  };
}
