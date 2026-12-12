import type { DownloadClientSummary, DownloadDelivery } from '@bookorbit/types'

/**
 * The client a release sent from the picker lands in. The picker never names one, so the server
 * takes the first enabled client of that delivery by priority, which is the order the summaries
 * arrive in. A direct download is fetched by the server itself and goes to no client.
 */
export function sendClientFor(delivery: DownloadDelivery, clients: readonly DownloadClientSummary[]): string | null {
  if (delivery === 'file') return null
  return clients.find((client) => client.delivery === delivery)?.name ?? null
}

export function canFilterBySource(source: { ok: boolean; count: number }, loading: boolean): boolean {
  return !loading && source.ok && source.count > 0
}
