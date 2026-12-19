import { EN } from './en'
import { FR } from './fr'
import { featureCatalog, frenchOrEnglish } from '@/i18n/feature-catalog'

export const BULK_REQUEST_MESSAGE_ROOT = 'bulkRequest'

const catalog = featureCatalog(frenchOrEnglish(BULK_REQUEST_MESSAGE_ROOT, EN, FR))

export const mergeBulkRequestMessages = catalog.merge

export const installBulkRequestMessages = catalog.install
