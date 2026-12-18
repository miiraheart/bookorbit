import { EN } from './en'
import { FR } from './fr'
import { featureCatalog, frenchOrEnglish } from '@/i18n/feature-catalog'

export const DISCOVER_MESSAGE_ROOT = 'discover'
export const DISCOVER_TITLE_KEY = `${DISCOVER_MESSAGE_ROOT}.title`
export const DISCOVER_SETTINGS_TITLE_KEY = `${DISCOVER_MESSAGE_ROOT}.settings.title`
export const DISCOVER_SETTINGS_DESCRIPTION_KEY = `${DISCOVER_MESSAGE_ROOT}.settings.description`

const catalog = featureCatalog(frenchOrEnglish(DISCOVER_MESSAGE_ROOT, EN, FR))

export const mergeDiscoverMessages = catalog.merge

export const installDiscoverMessages = catalog.install
