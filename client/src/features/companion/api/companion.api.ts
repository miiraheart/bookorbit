import type {
  CompanionBookOverview,
  CompanionEntityDetail,
  CompanionEntityPage,
  CompanionEntitySort,
  CompanionEntry,
  CompanionPositionRequest,
  StoryGuideEntityKind,
} from '@bookorbit/types'

import { api } from '@/lib/api'
import { apiError } from '@/lib/api-json'
import { COMPANION_MESSAGE_ROOT } from '../i18n'

const LOAD_FAILED = `${COMPANION_MESSAGE_ROOT}.states.loadFailed`

function base(bookId: number): string {
  return `/api/v1/companion/books/${bookId}`
}

async function read<T>(path: string): Promise<T> {
  const response = await api(path, { cache: 'no-store' })
  if (!response.ok) throw await apiError(response, LOAD_FAILED)
  return (await response.json()) as T
}

/** Null when the server has no Constellations or the book cannot be seen: the link then stays away. */
export async function getCompanionEntry(bookId: number): Promise<CompanionEntry | null> {
  const response = await api(`${base(bookId)}/entry`, { cache: 'no-store' })
  if (response.status === 404 || response.status === 403) return null
  if (!response.ok) throw await apiError(response, LOAD_FAILED)
  return (await response.json()) as CompanionEntry
}

export function getCompanionOverview(bookId: number): Promise<CompanionBookOverview> {
  return read(base(bookId))
}

export interface CompanionEntitiesQuery {
  sort: CompanionEntitySort
  kind: StoryGuideEntityKind | null
  cursor: string | null
}

export function getCompanionEntities(bookId: number, query: CompanionEntitiesQuery): Promise<CompanionEntityPage> {
  const params = new URLSearchParams({ sort: query.sort })
  if (query.kind) params.set('kind', query.kind)
  if (query.cursor) params.set('cursor', query.cursor)
  return read(`${base(bookId)}/entities?${params.toString()}`)
}

/** Null for an entity that is unknown or not met yet at her place: the server answers both alike. */
export async function getCompanionEntity(bookId: number, id: string): Promise<CompanionEntityDetail | null> {
  const response = await api(`${base(bookId)}/entities/${encodeURIComponent(id)}`, { cache: 'no-store' })
  if (response.status === 404) return null
  if (!response.ok) throw await apiError(response, LOAD_FAILED)
  return (await response.json()) as CompanionEntityDetail
}

export async function setCompanionPosition(bookId: number, request: CompanionPositionRequest): Promise<CompanionEntry> {
  const response = await api(`/api/v1/companion/position/${bookId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
  if (!response.ok) throw await apiError(response, `${COMPANION_MESSAGE_ROOT}.position.failed`)
  return (await response.json()) as CompanionEntry
}
