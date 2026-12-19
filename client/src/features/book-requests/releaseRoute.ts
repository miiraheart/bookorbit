import type { DownloadDelivery, ReleaseSendTargets } from '@bookorbit/types'

type Translate = (key: string, values?: Record<string, unknown>) => string

export type SendTarget = { kind: 'direct' } | { kind: 'client'; client: string } | { kind: 'none' } | { kind: 'unknown' }

/**
 * Where a release goes when sent: the client the server named for its delivery, nowhere for a
 * direct download, which the server fetches itself. Unknown when the server did not say.
 */
export function sendTargetFor(delivery: DownloadDelivery, targets: ReleaseSendTargets | undefined): SendTarget {
  if (delivery === 'file') return { kind: 'direct' }
  if (!targets) return { kind: 'unknown' }
  const client = targets[delivery]
  return client ? { kind: 'client', client } : { kind: 'none' }
}

export function protocolLabel(t: Translate, delivery: DownloadDelivery): string {
  return t(`bookRequests.releases.protocol.${delivery === 'file' ? 'direct' : delivery}`)
}

/** "C411 · Torrent · qBittorrent": the words the picker, the request and the toast share. */
export function releaseRouteParts(t: Translate, route: { source: string | null; delivery: DownloadDelivery; client: string | null }): string[] {
  const parts = [route.source ?? t('bookRequests.download.source.pasted'), protocolLabel(t, route.delivery)]
  if (route.client) parts.push(route.client)
  return parts
}

/** Begins with "Send", the word on the button, so speech input that says it still finds the button. */
export function sendAccessibleName(t: Translate, source: string, delivery: DownloadDelivery, targets: ReleaseSendTargets | undefined): string {
  const target = sendTargetFor(delivery, targets)
  switch (target.kind) {
    case 'direct':
      return t('bookRequests.releases.route.downloadDirect', { source })
    case 'client':
      return t('bookRequests.releases.route.sendTo', { source, client: target.client })
    case 'none':
      return t('bookRequests.releases.route.sendNoClient', { source, protocol: protocolLabel(t, delivery) })
    case 'unknown':
      return t('bookRequests.releases.route.send', { source })
  }
}

export function canFilterBySource(source: { ok: boolean; count: number }, loading: boolean): boolean {
  return !loading && source.ok && source.count > 0
}

/**
 * Sources that searched cleanly and found nothing share one chip when there are two or more: none of
 * them can be downloaded from, and a long strip of them pushes the failures, which matter, off a phone.
 */
export function groupEmptySources<T extends { ok: boolean; count: number }>(rows: readonly T[], loading: boolean): { listed: T[]; empty: T[] } {
  const empty = loading ? [] : rows.filter((row) => row.ok && row.count === 0)
  if (empty.length < 2) return { listed: [...rows], empty: [] }
  return { listed: rows.filter((row) => !empty.includes(row)), empty }
}
