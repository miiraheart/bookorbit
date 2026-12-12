import { watch, type WritableComputedRef } from 'vue'
import { DEFAULT_LOCALE, type Locale } from '@bookorbit/types'
import { i18n, type MessageSchema } from '@/i18n'
import { compileIcuCatalog } from '@/i18n/icu'

/** The book filter's Level field label, kept beside the feature so upstream catalog rewrites never touch it. */
export const LEVEL_FILTER_EN = { fields: { cefr: 'Level' } }
export const LEVEL_FILTER_FR = { fields: { cefr: 'Niveau' } }

function catalogFor(locale: string) {
  const filter = locale.toLowerCase().startsWith('fr') ? LEVEL_FILTER_FR : LEVEL_FILTER_EN
  return { book: { filter: { fields: filter.fields } } }
}

export function mergeLevelFilterMessages(locale: Locale): void {
  i18n.global.mergeLocaleMessage(locale, compileIcuCatalog(catalogFor(locale), locale) as unknown as MessageSchema)
}

let installed = false

/** Merges after every locale switch, as the read-along strings do. */
export function installLevelFilterMessages(): void {
  if (installed) return
  installed = true
  mergeLevelFilterMessages(DEFAULT_LOCALE)
  watch(() => (i18n.global.locale as WritableComputedRef<Locale>).value, mergeLevelFilterMessages, { immediate: true })
}
