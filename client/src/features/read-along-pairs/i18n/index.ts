import { effectScope, watch, type WritableComputedRef } from 'vue'
import { DEFAULT_LOCALE, type Locale } from '@bookorbit/types'
import { i18n, type MessageSchema } from '@/i18n'
import { compileIcuCatalog } from '@/i18n/icu'
import { FILTER_EN, MARKS_EN } from './en'
import { FILTER_FR, MARKS_FR } from './fr'

export const READ_ALONG_MARKS_ROOT = 'readAlongMarks'

function catalogFor(locale: string) {
  const french = locale.toLowerCase().startsWith('fr')
  const filter = french ? FILTER_FR : FILTER_EN
  return {
    [READ_ALONG_MARKS_ROOT]: french ? MARKS_FR : MARKS_EN,
    book: { filter: { fields: filter.fields, readAlongValues: filter.values } },
  }
}

export function mergeReadAlongMarksMessages(locale: Locale): void {
  i18n.global.mergeLocaleMessage(locale, compileIcuCatalog(catalogFor(locale), locale) as unknown as MessageSchema)
}

let installed = false

/** Merges after every locale switch, as the Goodreads strings do. */
export function installReadAlongMarksMessages(): void {
  if (installed) return
  installed = true
  mergeReadAlongMarksMessages(DEFAULT_LOCALE)
  // Detached: the first caller is often a component, and its unmount must not stop the watch for the whole app.
  effectScope(true).run(() => {
    watch(() => (i18n.global.locale as WritableComputedRef<Locale>).value, mergeReadAlongMarksMessages, { immediate: true })
  })
}

export function readAlongMarkKey(key: keyof typeof MARKS_EN): string {
  return `${READ_ALONG_MARKS_ROOT}.${key}`
}

export function readAlongFilterValueKey(field: 'mediaKinds' | 'readAlongState', value: string): string {
  return `book.filter.readAlongValues.${field}.${value}`
}
