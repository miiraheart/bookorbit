import { EN } from './en'
import { FR } from './fr'
import { featureCatalog, frenchOrEnglish } from '@/i18n/feature-catalog'

export const AUTHOR_WORKS_MESSAGE_ROOT = 'authorWorks'

const catalog = featureCatalog(frenchOrEnglish(AUTHOR_WORKS_MESSAGE_ROOT, EN, FR))

export const mergeAuthorWorksMessages = catalog.merge

export const installAuthorWorksMessages = catalog.install
