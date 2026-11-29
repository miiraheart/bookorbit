import type { ReadingSessionListKind, ReadingSessionListPage, ReadingSessionSourceBucket } from '@bookorbit/types'
import { api } from '@/lib/api'

export interface ReadingSessionListParams {
  source: ReadingSessionSourceBucket | null
  kind: ReadingSessionListKind | null
}

export async function fetchReadingSessions(
  params: ReadingSessionListParams,
  offset: number,
  limit: number,
  signal?: AbortSignal,
): Promise<ReadingSessionListPage> {
  const search = new URLSearchParams({ offset: String(offset), limit: String(limit) })
  if (params.source) search.set('source', params.source)
  if (params.kind) search.set('kind', params.kind)
  const res = await api(`/api/v1/reading-history/sessions?${search}`, { signal })
  if (!res.ok) throw new Error(`Reading sessions request failed: ${res.status}`)
  return res.json() as Promise<ReadingSessionListPage>
}
