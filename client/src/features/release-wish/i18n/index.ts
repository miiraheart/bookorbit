import { watch, type WritableComputedRef } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Locale } from '@bookorbit/types'
import { i18n, type MessageSchema } from '@/i18n'
import { compileIcuCatalog } from '@/i18n/icu'
import { EN } from './en'
import { FR } from './fr'

export const RELEASE_WISH_MESSAGE_ROOT = 'releaseWish'

function catalogFor(locale: string) {
  return { [RELEASE_WISH_MESSAGE_ROOT]: locale.toLowerCase().startsWith('fr') ? FR : EN }
}

export function mergeReleaseWishMessages(locale: Locale): void {
  i18n.global.mergeLocaleMessage(locale, compileIcuCatalog(catalogFor(locale), locale) as unknown as MessageSchema)
}

let installed = false

/** Merges after every locale switch: a catalog loads before its locale activates, so the merge lands on top of it. */
export function installReleaseWishMessages(): void {
  if (installed) return
  installed = true
  watch(() => (i18n.global.locale as WritableComputedRef<Locale>).value, mergeReleaseWishMessages, { immediate: true })
}

/** `t` scoped to this feature's catalog, installing it on first use. */
export function useReleaseWishText() {
  installReleaseWishMessages()
  const { t } = useI18n()
  return (key: string, params: Record<string, unknown> = {}) => t(`${RELEASE_WISH_MESSAGE_ROOT}.${key}`, params)
}
