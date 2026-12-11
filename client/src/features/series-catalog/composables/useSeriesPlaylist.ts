import { ref } from 'vue'
import { api } from '@/lib/api'
import { apiJson, jsonBody } from '@/lib/api-json'

/** The parts of a playlist this feature reads. Kept here so the series pages build on servers without playlists. */
export interface PlaylistChoice {
  id: number
  name: string
}

/** A book a playlist keeps as a wanted row because the library does not have it yet. */
export interface WantedPlaylistBook {
  title: string
  author: string | null
  isbn: string | null
}

const PLAYLISTS = '/api/v1/playlists'

/**
 * "Add series to playlist": available when the server answers for playlists (a server without
 * them answers 404, and the action stays hidden). Books are added in the order given; books not in
 * the library become wanted rows.
 */
export function useSeriesPlaylist() {
  const available = ref(false)
  const playlists = ref<PlaylistChoice[]>([])

  async function load(): Promise<void> {
    try {
      const response = await api(PLAYLISTS)
      if (!response.ok) {
        available.value = false
        return
      }
      const body = (await response.json()) as { id: number; name: string }[]
      playlists.value = Array.isArray(body) ? body.map((entry) => ({ id: entry.id, name: entry.name })) : []
      available.value = Array.isArray(body)
    } catch {
      available.value = false
    }
  }

  async function add(target: { id: number } | { name: string }, bookIds: number[], wanted: WantedPlaylistBook[]): Promise<PlaylistChoice> {
    const playlist = 'id' in target ? playlists.value.find((entry) => entry.id === target.id)! : await apiJson<PlaylistChoice>(PLAYLISTS, jsonBody('POST', { name: target.name }), 'seriesCatalog.saveFailed')
    await apiJson<unknown>(`${PLAYLISTS}/${playlist.id}/items`, jsonBody('POST', { bookIds, ...(wanted.length ? { wanted } : {}) }), 'seriesCatalog.saveFailed')
    if (!('id' in target)) playlists.value = [...playlists.value, { id: playlist.id, name: playlist.name }]
    return { id: playlist.id, name: playlist.name }
  }

  return { available, playlists, load, add }
}
