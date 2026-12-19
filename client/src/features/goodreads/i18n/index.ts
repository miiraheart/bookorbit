import { GOODREADS_LIST_SHELF, type BookRequestMediaKind } from '@bookorbit/types'
import { EN } from './en'
import { FR } from './fr'
import { featureCatalog, frenchOrEnglish } from '@/i18n/feature-catalog'

export const GOODREADS_MESSAGE_ROOT = 'goodreads'
export const GOODREADS_TITLE_KEY = `${GOODREADS_MESSAGE_ROOT}.title`

const catalog = featureCatalog(frenchOrEnglish(GOODREADS_MESSAGE_ROOT, EN, FR))

export const mergeGoodreadsMessages = catalog.merge

export const installGoodreadsMessages = catalog.install

/** A shelf Goodreads names itself gets a translated label; a custom shelf keeps its own name. */
export function goodreadsShelfLabelKey(shelf: string): string | null {
  return shelf in EN.shelves ? `${GOODREADS_MESSAGE_ROOT}.shelves.${shelf}` : null
}

/** A followed list's tab is named as such; Goodreads' own shelves are translated; a custom shelf keeps its name. */
export function goodreadsShelfLabel(shelf: string, translate: (key: string) => string): string {
  if (shelf === GOODREADS_LIST_SHELF) return translate(`${GOODREADS_MESSAGE_ROOT}.listShelf`)
  const key = goodreadsShelfLabelKey(shelf)
  return key ? translate(key) : shelf
}

const REQUEST_KEYS: Record<BookRequestMediaKind, { request: string; view: string; state: string }> = {
  ebook: { request: 'requestEbook', view: 'viewEbookRequest', state: 'ebookRequestState' },
  audiobook: { request: 'requestAudiobook', view: 'viewAudiobookRequest', state: 'audiobookRequestState' },
}

/** The message keys, under the Goodreads root, for requesting one media kind and for its existing request. */
export function goodreadsRequestKeys(kind: BookRequestMediaKind): { request: string; view: string; state: string } {
  return REQUEST_KEYS[kind]
}
