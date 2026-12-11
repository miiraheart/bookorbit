import { watch, type WritableComputedRef } from 'vue'
import type { Locale } from '@bookorbit/types'
import { i18n, type MessageSchema } from '@/i18n'
import { compileIcuCatalog } from '@/i18n/icu'
import { EN } from './en'
import { FR } from './fr'

export const DISCOVER_MESSAGE_ROOT = 'discover'
export const DISCOVER_TITLE_KEY = `${DISCOVER_MESSAGE_ROOT}.title`
export const DISCOVER_SETTINGS_TITLE_KEY = `${DISCOVER_MESSAGE_ROOT}.settings.title`
export const DISCOVER_SETTINGS_DESCRIPTION_KEY = `${DISCOVER_MESSAGE_ROOT}.settings.description`

function catalogFor(locale: string) {
  return { [DISCOVER_MESSAGE_ROOT]: locale.toLowerCase().startsWith('fr') ? FR : EN }
}

export function mergeDiscoverMessages(locale: Locale): void {
  i18n.global.mergeLocaleMessage(locale, compileIcuCatalog(catalogFor(locale), locale) as unknown as MessageSchema)
}

let installed = false

/** Merges after every locale switch: a catalog loads before its locale activates, so the merge lands on top of it. */
export function installDiscoverMessages(): void {
  if (installed) return
  installed = true
  watch(() => (i18n.global.locale as WritableComputedRef<Locale>).value, mergeDiscoverMessages, { immediate: true })
}
