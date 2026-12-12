import { watch, type WritableComputedRef } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Locale } from '@bookorbit/types'
import { i18n, type MessageSchema } from '@/i18n'
import { compileIcuCatalog } from '@/i18n/icu'
import { EN } from './en'
import { FR } from './fr'
import { JOB_TYPES_EN, JOB_TYPES_FR } from './job-types'

export const ACTIVITY_MESSAGE_ROOT = 'activityOrb'

function catalogFor(locale: string) {
  const french = locale.toLowerCase().startsWith('fr')
  return { [ACTIVITY_MESSAGE_ROOT]: french ? FR : EN, jobsArea: { types: french ? JOB_TYPES_FR : JOB_TYPES_EN } }
}

export function mergeActivityMessages(locale: Locale): void {
  i18n.global.mergeLocaleMessage(locale, compileIcuCatalog(catalogFor(locale), locale) as unknown as MessageSchema)
}

let installed = false

/** Merges after every locale switch: a catalog loads before its locale activates, so the merge lands on top of it. */
export function installActivityMessages(): void {
  if (installed) return
  installed = true
  watch(() => (i18n.global.locale as WritableComputedRef<Locale>).value, mergeActivityMessages, { immediate: true })
}

/** `t` scoped to this feature's catalog, installing it on first use. */
export function useActivityText() {
  installActivityMessages()
  const { t } = useI18n()
  return (key: string, params: Record<string, unknown> = {}) => t(`${ACTIVITY_MESSAGE_ROOT}.${key}`, params)
}
