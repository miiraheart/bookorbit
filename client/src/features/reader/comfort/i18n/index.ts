import { useI18n } from 'vue-i18n'
import { EN } from './en'
import { FR } from './fr'
import { featureCatalog, frenchOrEnglish } from '@/i18n/feature-catalog'

export const READER_COMFORT_ROOT = 'readerComfort'

const catalog = featureCatalog(frenchOrEnglish(READER_COMFORT_ROOT, EN, FR))

export const mergeReaderComfortMessages = catalog.merge

export const installReaderComfortMessages = catalog.install

/** `t` for this feature's strings: `ct('aids.ruler')`. */
export function useComfortI18n() {
  installReaderComfortMessages()
  const { t } = useI18n()
  const ct = (key: string, params: Record<string, unknown> = {}) => t(`${READER_COMFORT_ROOT}.${key}`, params)
  return { t, ct }
}
