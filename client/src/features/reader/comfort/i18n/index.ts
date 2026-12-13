import { effectScope, watch, type WritableComputedRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { DEFAULT_LOCALE, type Locale } from '@bookorbit/types'
import { i18n, type MessageSchema } from '@/i18n'
import { compileIcuCatalog } from '@/i18n/icu'
import { EN } from './en'
import { FR } from './fr'

export const READER_COMFORT_ROOT = 'readerComfort'

function catalogFor(locale: string) {
  return { [READER_COMFORT_ROOT]: locale.toLowerCase().startsWith('fr') ? FR : EN }
}

export function mergeReaderComfortMessages(locale: Locale): void {
  i18n.global.mergeLocaleMessage(locale, compileIcuCatalog(catalogFor(locale), locale) as unknown as MessageSchema)
}

let installed = false

/**
 * Merges after every locale switch: a catalog loads before its locale activates, so the merge lands on
 * top of it. The watcher lives in its own scope: inside the first component's, it would stop with it.
 */
export function installReaderComfortMessages(): void {
  if (installed) return
  installed = true
  mergeReaderComfortMessages(DEFAULT_LOCALE)
  effectScope(true).run(() => {
    watch(() => (i18n.global.locale as WritableComputedRef<Locale>).value, mergeReaderComfortMessages, { immediate: true })
  })
}

/** `t` for this feature's strings: `ct('aids.ruler')`. */
export function useComfortI18n() {
  installReaderComfortMessages()
  const { t } = useI18n()
  const ct = (key: string, params: Record<string, unknown> = {}) => t(`${READER_COMFORT_ROOT}.${key}`, params)
  return { t, ct }
}
