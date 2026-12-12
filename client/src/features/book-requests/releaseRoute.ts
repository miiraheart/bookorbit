import type { DownloadClientSummary, DownloadDelivery, IndexerSearchFailure } from '@bookorbit/types'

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

/** Failures a person fixes in the source's settings rather than by searching again. */
export const SETTINGS_FIXED_FAILURES: readonly IndexerSearchFailure[] = ['unauthorized', 'credentialUnreadable', 'noAdapter']

/**
 * Past a handful of sources failing the same way, they read as one line with their names behind it.
 * Sources with results, and any failing differently, stay listed one by one.
 */
export function groupFailedSources<T extends { ok: boolean; failure: IndexerSearchFailure | null }>(
  rows: readonly T[],
  threshold = 4,
): { listed: T[]; groups: { failure: IndexerSearchFailure; rows: T[] }[] } {
  const byFailure = new Map<IndexerSearchFailure, T[]>()
  for (const row of rows) {
    if (row.ok) continue
    const failure = row.failure ?? 'error'
    byFailure.set(failure, [...(byFailure.get(failure) ?? []), row])
  }
  const grouped = new Set([...byFailure].filter(([, members]) => members.length > threshold).map(([failure]) => failure))
  return {
    listed: rows.filter((row) => row.ok || !grouped.has(row.failure ?? 'error')),
    groups: [...grouped].map((failure) => ({ failure, rows: byFailure.get(failure)! })),
  }
}

/** The source's own reason, without the source name it starts with, short enough for one line. */
export function shortReason(name: string, error: string | null | undefined, max = 90): string | null {
  const text = (error ?? '').replace(new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\s*`), '').trim()
  if (!text) return null
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}...` : text
}
