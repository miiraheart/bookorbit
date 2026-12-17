import { watch, type WritableComputedRef } from 'vue'
import type { Locale } from '@bookorbit/types'
import { i18n, type MessageSchema } from '@/i18n'
import { compileIcuCatalog } from '@/i18n/icu'
import { EN } from './en'
import { FR } from './fr'

export const COMPANION_MESSAGE_ROOT = 'companion'
export const COMPANION_TITLE_KEY = `${COMPANION_MESSAGE_ROOT}.title`

function catalogFor(locale: string) {
  return { [COMPANION_MESSAGE_ROOT]: locale.toLowerCase().startsWith('fr') ? FR : EN }
}

export function mergeCompanionMessages(locale: Locale): void {
  i18n.global.mergeLocaleMessage(locale, compileIcuCatalog(catalogFor(locale), locale) as unknown as MessageSchema)
}

let installed = false

/** Merges after every locale switch: a catalog loads before its locale activates, so the merge lands on top of it. */
export function installCompanionMessages(): void {
  if (installed) return
  installed = true
  watch(() => (i18n.global.locale as WritableComputedRef<Locale>).value, mergeCompanionMessages, { immediate: true })
}

/** Whether a tie type has its own wording in the catalog. */
export function hasTieWording(type: string): boolean {
  return type in EN.ties && type !== 'unknownIn'
}
