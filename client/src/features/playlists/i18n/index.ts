import { watch, type WritableComputedRef } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Locale } from '@bookorbit/types'
import { i18n, type MessageSchema } from '@/i18n'
import { compileIcuCatalog } from '@/i18n/icu'
import { EN } from './en'
import { FR } from './fr'

export const PLAYLISTS_MESSAGE_ROOT = 'playlists'
export const PLAYLISTS_TITLE_KEY = `${PLAYLISTS_MESSAGE_ROOT}.title`

function catalogFor(locale: string) {
  return { [PLAYLISTS_MESSAGE_ROOT]: locale.toLowerCase().startsWith('fr') ? FR : EN }
}

export function mergePlaylistMessages(locale: Locale): void {
  i18n.global.mergeLocaleMessage(locale, compileIcuCatalog(catalogFor(locale), locale) as unknown as MessageSchema)
}

let installed = false

/** Merges after every locale switch: a catalog loads before its locale activates, so the merge lands on top of it. */
export function installPlaylistMessages(): void {
  if (installed) return
  installed = true
  watch(() => (i18n.global.locale as WritableComputedRef<Locale>).value, mergePlaylistMessages, { immediate: true })
}

/** Playlist copy by its key under `playlists.`, outside a component too. Keeps the keys out of the shared locale catalogs. */
export function playlistText(key: string, params: Record<string, unknown> = {}): string {
  return i18n.global.t(`${PLAYLISTS_MESSAGE_ROOT}.${key}`, params)
}

export function usePlaylistText() {
  const { t } = useI18n()
  return (key: string, params: Record<string, unknown> = {}): string => t(`${PLAYLISTS_MESSAGE_ROOT}.${key}`, params)
}
