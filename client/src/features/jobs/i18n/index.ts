import { watch, type WritableComputedRef } from 'vue'
import type { Locale } from '@bookorbit/types'
import { i18n, type MessageSchema } from '@/i18n'
import { compileIcuCatalog } from '@/i18n/icu'
import { EN } from './en'
import { FR } from './fr'

function catalogFor(locale: string) {
  return { jobsArea: { types: locale.toLowerCase().startsWith('fr') ? FR : EN } }
}

export function mergeForkJobMessages(locale: Locale): void {
  i18n.global.mergeLocaleMessage(locale, compileIcuCatalog(catalogFor(locale), locale) as unknown as MessageSchema)
}

let installed = false

/** Merges after every locale switch: a catalog loads before its locale activates, so the merge lands on top of it. */
export function installForkJobMessages(): void {
  if (installed) return
  installed = true
  watch(() => (i18n.global.locale as WritableComputedRef<Locale>).value, mergeForkJobMessages, { immediate: true })
}
