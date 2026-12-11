import { ref } from 'vue'
import type { ServerFeature } from '@bookorbit/types'
import { useAppInfo } from '@/features/settings/composables/useAppInfo'
import { apiJson, jsonBody } from '@/lib/api-json'

/** The parts of a playlist this feature reads. Kept here so the series pages build where playlists are not part of the app. */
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
/** The server says it has playlists through this feature; the action stays hidden without it. */
const PLAYLISTS_FEATURE = 'playlists' as ServerFeature

/**
 * "Add series to playlist", on the playlist routes: the reader's manual playlists to choose from,
 * a new one named after the series, and the books added in reading order, the ones not in the
 * library as wanted rows that fill themselves when they land.
 */
export function useSeriesPlaylist() {
  const appInfo = useAppInfo()
  const available = ref(false)
  const playlists = ref<PlaylistChoice[]>([])

  async function load(): Promise<void> {
    await appInfo.ensureAppInfo()
    available.value = appInfo.features.value.includes(PLAYLISTS_FEATURE)
    if (!available.value) return
    try {
      const body = await apiJson<{ id: number; name: string; kind?: string; archived?: boolean }[]>(PLAYLISTS, undefined, 'seriesCatalog.loadFailed')
      playlists.value = body.filter((entry) => (entry.kind ?? 'manual') === 'manual' && !entry.archived).map((entry) => ({ id: entry.id, name: entry.name }))
    } catch {
      playlists.value = []
    }
  }

  async function add(target: { id: number } | { name: string }, bookIds: number[], wanted: WantedPlaylistBook[]): Promise<PlaylistChoice> {
    const playlist =
      'id' in target ? playlists.value.find((entry) => entry.id === target.id)! : await apiJson<PlaylistChoice>(PLAYLISTS, jsonBody('POST', { name: target.name }), 'seriesCatalog.playlistFailed')
    await apiJson<unknown>(`${PLAYLISTS}/${playlist.id}/items`, jsonBody('POST', { bookIds, at: 'end', ...(wanted.length ? { wanted } : {}) }), 'seriesCatalog.playlistFailed')
    if (!('id' in target)) playlists.value = [...playlists.value, { id: playlist.id, name: playlist.name }]
    return { id: playlist.id, name: playlist.name }
  }

  return { available, playlists, load, add }
}
