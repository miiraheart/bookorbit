import type {
  PlaylistAddRequest,
  PlaylistAddResult,
  PlaylistBookIndex,
  PlaylistDetail,
  PlaylistExportFormat,
  PlaylistFormat,
  PlaylistImportConfirm,
  PlaylistImportFormat,
  PlaylistImportPreview,
  PlaylistItemView,
  PlaylistItemsResponse,
  PlaylistSummary,
  UpNextFillRequest,
  UpNextResponse,
} from '@bookorbit/types'
import { api } from '@/lib/api'

const BASE = '/api/v1/playlists'

export type PlaylistFields = Partial<
  Pick<
    PlaylistDetail,
    | 'name'
    | 'description'
    | 'icon'
    | 'color'
    | 'kind'
    | 'filter'
    | 'sort'
    | 'limitCount'
    | 'limitMinutes'
    | 'limitPick'
    | 'targetDate'
    | 'pinnedHome'
    | 'pinnedSidebar'
    | 'pinOrder'
    | 'archived'
  >
>

export type PlaylistItemPatch = Partial<{
  note: string | null
  dueDate: string | null
  label: string | null
  format: PlaylistFormat
  requestId: number | null
  position: number
}>

export class PlaylistRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

async function request<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await api(`${BASE}${path}`, {
    method: init?.method ?? 'GET',
    ...(init?.body !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(init.body) } : {}),
  })
  if (!res.ok) {
    const payload = (await res.json().catch(() => null)) as { message?: unknown } | null
    throw new PlaylistRequestError(res.status, typeof payload?.message === 'string' ? payload.message : `HTTP ${res.status}`)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

export const playlistsApi = {
  list: () => request<PlaylistSummary[]>(''),
  get: (id: number) => request<PlaylistDetail>(`/${id}`),
  items: (id: number) => request<PlaylistItemsResponse>(`/${id}/items`),
  create: (fields: PlaylistFields & { name: string }) => request<PlaylistDetail>('', { method: 'POST', body: fields }),
  update: (id: number, fields: PlaylistFields) => request<PlaylistDetail>(`/${id}`, { method: 'PATCH', body: fields }),
  remove: (id: number) => request<void>(`/${id}`, { method: 'DELETE' }),
  reorder: (ids: number[]) => request<void>('/reorder', { method: 'POST', body: { ids } }),
  addBooks: (id: number, body: PlaylistAddRequest) => request<PlaylistAddResult>(`/${id}/items`, { method: 'POST', body }),
  bulk: (bookIds: number[], playlistIds: number[], createName?: string) =>
    request<{ playlists: number[]; added: number }>('/bulk', {
      method: 'POST',
      body: { bookIds, playlistIds, ...(createName ? { create: { name: createName } } : {}) },
    }),
  removeItems: (id: number, body: { itemIds?: number[]; bookIds?: number[] }) =>
    request<{ removed: number }>(`/${id}/items`, { method: 'DELETE', body }),
  reorderItems: (id: number, itemIds: number[]) => request<void>(`/${id}/items/order`, { method: 'PUT', body: { itemIds } }),
  moveItems: (id: number, itemIds: number[], toPlaylistId: number, copy: boolean) =>
    request<PlaylistAddResult>(`/${id}/items/move`, { method: 'POST', body: { itemIds, toPlaylistId, copy } }),
  updateItem: (id: number, itemId: number, patch: PlaylistItemPatch) =>
    request<{ ok: true }>(`/${id}/items/${itemId}`, { method: 'PATCH', body: patch }),
  next: (id: number, mode: 'any' | 'audio' = 'any') => request<{ item: PlaylistItemView | null }>(`/${id}/next?mode=${mode}`),
  freeze: (id: number) => request<PlaylistDetail>(`/${id}/freeze`, { method: 'POST' }),
  duplicate: (id: number) => request<PlaylistDetail>(`/${id}/duplicate`, { method: 'POST' }),
  bookIndex: () => request<PlaylistBookIndex>('/book-index'),
  upNext: () => request<UpNextResponse>('/up-next'),
  upNextUndo: (bookId: number) => request<UpNextResponse>('/up-next/undo', { method: 'POST', body: { bookId } }),
  upNextFill: (body: UpNextFillRequest) => request<{ added: number }>('/up-next/fill', { method: 'POST', body }),
  importPreview: (format: PlaylistImportFormat, content: string, name?: string) =>
    request<PlaylistImportPreview>('/import/preview', { method: 'POST', body: { format, content, ...(name ? { name } : {}) } }),
  importConfirm: (body: PlaylistImportConfirm) => request<PlaylistDetail>('/import/confirm', { method: 'POST', body }),
  async uploadCover(id: number, file: File): Promise<{ coverVersion: number }> {
    const form = new FormData()
    form.append('file', file)
    const res = await api(`${BASE}/${id}/cover`, { method: 'POST', body: form })
    if (!res.ok) {
      const payload = (await res.json().catch(() => null)) as { message?: unknown } | null
      throw new PlaylistRequestError(res.status, typeof payload?.message === 'string' ? payload.message : `HTTP ${res.status}`)
    }
    return (await res.json()) as { coverVersion: number }
  },
  removeCover: (id: number) => request<void>(`/${id}/cover`, { method: 'DELETE' }),
  async exportFile(id: number, format: PlaylistExportFormat): Promise<{ blob: Blob; filename: string }> {
    const res = await api(`${BASE}/${id}/export?format=${format}`)
    if (!res.ok) throw new PlaylistRequestError(res.status, `HTTP ${res.status}`)
    const disposition = res.headers.get('Content-Disposition') ?? ''
    const match = /filename\*=UTF-8''([^;]+)/.exec(disposition)
    return { blob: await res.blob(), filename: match ? decodeURIComponent(match[1]!) : `playlist.${format}` }
  },
  coverUrl: (id: number, version: number) => `${BASE}/${id}/cover?v=${version}`,
}
