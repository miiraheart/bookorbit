import { featureCatalog } from '@/i18n/feature-catalog'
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

const catalog = featureCatalog(catalogFor)

export const mergeReadAlongMarksMessages = catalog.merge

export const installReadAlongMarksMessages = catalog.install

export function readAlongMarkKey(key: keyof typeof MARKS_EN): string {
  return `${READ_ALONG_MARKS_ROOT}.${key}`
}

export function readAlongFilterValueKey(field: 'mediaKinds' | 'readAlongState', value: string): string {
  return `book.filter.readAlongValues.${field}.${value}`
}
