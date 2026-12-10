export const VAPID_SUBJECT_SETTING = 'PUSH_VAPID_SUBJECT';

/** Either the subject sent to the browser push services, or why sending stays off. */
export type VapidSubjectResolution = { subject: string; reason: null } | { subject: null; reason: string };

/**
 * The subject identifies this instance to Apple, Google and Mozilla, so it is the instance's own
 * https origin and never an email address. An explicit setting wins; otherwise the configured app
 * URL is used when it qualifies. Nothing is invented: without a usable value, sending is disabled.
 */
export function resolveVapidSubject(configured: string | undefined, appUrl: string): VapidSubjectResolution {
  const explicit = configured?.trim();
  if (explicit) return checkSubject(explicit, VAPID_SUBJECT_SETTING);
  return checkSubject(appUrl.trim(), 'APP_URL');
}

function checkSubject(value: string, source: string): VapidSubjectResolution {
  if (value.includes('@') || value.toLowerCase().startsWith('mailto:')) {
    return { subject: null, reason: `${source} looks like an email address; the push subject must be the instance's public https URL` };
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { subject: null, reason: `${source} is not a valid URL` };
  }
  if (url.protocol !== 'https:') {
    return { subject: null, reason: `${source} is not an https URL; set ${VAPID_SUBJECT_SETTING} to the instance's public https URL` };
  }
  if (url.hostname === 'localhost' || url.hostname.endsWith('.localhost')) {
    return { subject: null, reason: `${source} points to localhost, which Apple's push service refuses` };
  }
  return { subject: url.origin, reason: null };
}
