import { ref } from 'vue'
import type { PlaylistAddRequest, PlaylistAddResult, PlaylistDetail } from '@bookorbit/types'
import { playlistsApi } from '../lib/playlists-api'
import { usePlaylists } from './usePlaylists'

export type WantedBook = NonNullable<PlaylistAddRequest['wanted']>[number]
export type PickerSelection = { bookIds: number[]; wanted: WantedBook[] }

/** What the shared picker is open for; null while it is closed. One picker serves the whole app. */
const pickerSelection = ref<PickerSelection | null>(null)
let afterPick: (() => void) | null = null

/**
 * Adding books to playlists, from anywhere: a card menu, a selection, a reader menu, or a whole series.
 * Books keep the order they are given in, and books a playlist already holds are skipped.
 */
export function useAddToPlaylist() {
  const { refresh } = usePlaylists()

  async function addBooks(
    playlistId: number,
    bookIds: number[],
    at?: 'end' | 'start' | number,
    wanted: WantedBook[] = [],
  ): Promise<PlaylistAddResult> {
    const result = await playlistsApi.addBooks(playlistId, { bookIds, ...(at !== undefined ? { at } : {}), ...(wanted.length ? { wanted } : {}) })
    void refresh()
    return result
  }

  async function addToNew(name: string, bookIds: number[], wanted: WantedBook[] = []): Promise<PlaylistDetail> {
    const created = await playlistsApi.create({ name })
    if (bookIds.length > 0 || wanted.length > 0) await playlistsApi.addBooks(created.id, { bookIds, ...(wanted.length ? { wanted } : {}) })
    void refresh()
    return created
  }

  /** Opens the shared picker. `onDone` runs once when it closes after a change, such as leaving select mode. */
  function openPicker(bookIds: number[], onDone?: () => void): void {
    if (bookIds.length === 0) return
    afterPick = onDone ?? null
    pickerSelection.value = { bookIds: [...bookIds], wanted: [] }
  }

  /** Opens the picker for a book the library does not have: it lands as a wanted row, never requested on its own. */
  function openPickerForWanted(wanted: WantedBook): void {
    afterPick = null
    pickerSelection.value = { bookIds: [], wanted: [wanted] }
  }

  function closePicker(changed: boolean): void {
    pickerSelection.value = null
    const done = afterPick
    afterPick = null
    if (changed) done?.()
  }

  return { addBooks, addToNew, openPicker, openPickerForWanted, closePicker, pickerSelection }
}
