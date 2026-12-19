import { useI18n } from 'vue-i18n'
import { EN } from './en'
import { FR } from './fr'
import { featureCatalog, frenchOrEnglish } from '@/i18n/feature-catalog'

export const RELEASE_WISH_MESSAGE_ROOT = 'releaseWish'

const catalog = featureCatalog(frenchOrEnglish(RELEASE_WISH_MESSAGE_ROOT, EN, FR))

export const mergeReleaseWishMessages = catalog.merge

export const installReleaseWishMessages = catalog.install

/** `t` scoped to this feature's catalog, installing it on first use. */
export function useReleaseWishText() {
  installReleaseWishMessages()
  const { t } = useI18n()
  return (key: string, params: Record<string, unknown> = {}) => t(`${RELEASE_WISH_MESSAGE_ROOT}.${key}`, params)
}
