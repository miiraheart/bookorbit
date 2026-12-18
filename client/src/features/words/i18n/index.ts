import { watch, type WritableComputedRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { DEFAULT_LOCALE, type Locale } from '@bookorbit/types'
import { i18n, type MessageSchema } from '@/i18n'
import { compileIcuCatalog } from '@/i18n/icu'
import { EN } from './en'
import { FR } from './fr'

export const WORDS_ROOT = 'vocab'
export const WORDS_TITLE_KEY = `${WORDS_ROOT}.page.title`
export const WORDS_ANKI_TITLE_KEY = `${WORDS_ROOT}.anki.navLabel`
export const WORDS_ANKI_DESCRIPTION_KEY = `${WORDS_ROOT}.anki.navDescription`

function catalogFor(locale: string) {
  return { [WORDS_ROOT]: locale.toLowerCase().startsWith('fr') ? FR : EN }
}

export function mergeWordsMessages(locale: Locale): void {
  i18n.global.mergeLocaleMessage(locale, compileIcuCatalog(catalogFor(locale), locale) as unknown as MessageSchema)
}

let installed = false

/** Merges after every locale switch: a catalog loads before its locale activates, so the merge lands on top of it. */
export function installWordsMessages(): void {
  if (installed) return
  installed = true
  mergeWordsMessages(DEFAULT_LOCALE)
  watch(() => (i18n.global.locale as WritableComputedRef<Locale>).value, mergeWordsMessages, { immediate: true })
}

// Installed when the module loads, never inside a component: a watch made in a component's setup stops when it unmounts.
installWordsMessages()

/** `t` for this feature's strings: `wt('lesson.start')`. */
export function useWordsI18n() {
  const { t, d } = useI18n()
  const wt = (key: string, params: Record<string, unknown> = {}) => t(`${WORDS_ROOT}.${key}`, params)
  return { t, d, wt }
}
