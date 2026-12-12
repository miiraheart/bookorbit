import { watch, type WritableComputedRef } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Locale } from '@bookorbit/types'
import { i18n, type MessageSchema } from '@/i18n'
import { compileIcuCatalog } from '@/i18n/icu'
import { EN, FAILURES_EN } from './en'
import { FAILURES_FR, FR } from './fr'

export const RELEASE_ROUTE_MESSAGE_ROOT = 'releaseRoute'

function catalogFor(locale: string) {
  const french = locale.toLowerCase().startsWith('fr')
  return { [RELEASE_ROUTE_MESSAGE_ROOT]: french ? FR : EN, bookRequests: { releases: { failures: french ? FAILURES_FR : FAILURES_EN } } }
}

export function mergeReleaseRouteMessages(locale: Locale): void {
  i18n.global.mergeLocaleMessage(locale, compileIcuCatalog(catalogFor(locale), locale) as unknown as MessageSchema)
}

let installed = false

/** Merges after every locale switch: a catalog loads before its locale activates, so the merge lands on top of it. */
export function installReleaseRouteMessages(): void {
  if (installed) return
  installed = true
  watch(() => (i18n.global.locale as WritableComputedRef<Locale>).value, mergeReleaseRouteMessages, { immediate: true })
}

/** `t` scoped to this feature's catalog, installing it on first use. */
export function useReleaseRouteText() {
  installReleaseRouteMessages()
  const { t } = useI18n()
  return (key: string, params: Record<string, unknown> = {}) => t(`${RELEASE_ROUTE_MESSAGE_ROOT}.${key}`, params)
}
