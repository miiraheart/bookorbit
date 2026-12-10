/**
 * Mirrors the unread count on the installed app's icon. A push sets a plain badge from the
 * worker; once the app knows the real count it replaces it, and clears it when nothing is unread.
 */
export function syncAppBadge(unread: number): void {
  if (typeof navigator === 'undefined' || typeof navigator.setAppBadge !== 'function') return
  const pending = unread > 0 ? navigator.setAppBadge(unread) : navigator.clearAppBadge()
  void pending.catch(() => undefined)
}
