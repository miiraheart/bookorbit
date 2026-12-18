import { effectScope, watch, type WritableComputedRef } from 'vue'
import { DEFAULT_LOCALE, type Locale } from '@bookorbit/types'
import { i18n, type MessageSchema } from '@/i18n'
import { compileIcuCatalog } from '@/i18n/icu'

/**
 * A feature's own wording, merged into the app catalog for the default locale and again after every
 * locale switch: a catalog loads before its locale activates, so the merge lands on top of it. The
 * watcher lives in its own scope: inside the first component that installs it, it would stop with it.
 */
export function featureCatalog(catalogFor: (locale: string) => Record<string, unknown>) {
  let installed = false

  function merge(locale: Locale): void {
    i18n.global.mergeLocaleMessage(locale, compileIcuCatalog(catalogFor(locale), locale) as unknown as MessageSchema)
  }

  function install(): void {
    if (installed) return
    installed = true
    merge(DEFAULT_LOCALE)
    effectScope(true).run(() => {
      watch(() => (i18n.global.locale as WritableComputedRef<Locale>).value, merge, { immediate: true })
    })
  }

  return { merge, install }
}

/** The usual catalog shape: one root key holding the English or the French messages. */
export function frenchOrEnglish(root: string, en: Record<string, unknown>, fr: Record<string, unknown>) {
  return (locale: string) => ({ [root]: locale.toLowerCase().startsWith('fr') ? fr : en })
}
