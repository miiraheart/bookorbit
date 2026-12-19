import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, nextTick, type WritableComputedRef } from 'vue'
import { mount } from '@vue/test-utils'
import type { Locale } from '@bookorbit/types'
import { i18n } from '@/i18n'
import { AUTHOR_WORKS_MESSAGE_ROOT, installAuthorWorksMessages } from '@/features/author-works/i18n'
import { EN as AUTHOR_WORKS_EN } from '@/features/author-works/i18n/en'
import { FR as AUTHOR_WORKS_FR } from '@/features/author-works/i18n/fr'
import { BULK_REQUEST_MESSAGE_ROOT, installBulkRequestMessages } from '@/features/bulk-request/i18n'
import { EN as BULK_REQUEST_EN } from '@/features/bulk-request/i18n/en'
import { FR as BULK_REQUEST_FR } from '@/features/bulk-request/i18n/fr'
import { DISCOVER_MESSAGE_ROOT, installDiscoverMessages } from '@/features/discover/i18n'
import { EN as DISCOVER_EN } from '@/features/discover/i18n/en'
import { FR as DISCOVER_FR } from '@/features/discover/i18n/fr'
import { GOODREADS_MESSAGE_ROOT, installGoodreadsMessages } from '@/features/goodreads/i18n'
import { EN as GOODREADS_EN } from '@/features/goodreads/i18n/en'
import { FR as GOODREADS_FR } from '@/features/goodreads/i18n/fr'
import { READ_ALONG_MARKS_ROOT, installReadAlongMarksMessages } from '@/features/read-along-pairs/i18n'
import { MARKS_EN } from '@/features/read-along-pairs/i18n/en'
import { MARKS_FR } from '@/features/read-along-pairs/i18n/fr'
import { READER_COMFORT_ROOT, installReaderComfortMessages } from '@/features/reader/comfort/i18n'
import { EN as COMFORT_EN } from '@/features/reader/comfort/i18n/en'
import { FR as COMFORT_FR } from '@/features/reader/comfort/i18n/fr'
import { RELEASE_WISH_MESSAGE_ROOT, installReleaseWishMessages } from '@/features/release-wish/i18n'
import { EN as RELEASE_WISH_EN } from '@/features/release-wish/i18n/en'
import { FR as RELEASE_WISH_FR } from '@/features/release-wish/i18n/fr'

const locale = i18n.global.locale as WritableComputedRef<Locale>

/** The first plain string, without placeholders, that the two catalogs word differently. */
function differingLeaf(en: unknown, fr: unknown, path: string[] = []): { path: string; en: string; fr: string } | null {
  if (typeof en === 'string' && typeof fr === 'string') {
    return en !== fr && !/[{}@|]/.test(en + fr) ? { path: path.join('.'), en, fr } : null
  }
  if (!en || !fr || typeof en !== 'object' || typeof fr !== 'object') return null
  for (const key of Object.keys(en)) {
    const found = differingLeaf((en as Record<string, unknown>)[key], (fr as Record<string, unknown>)[key], [...path, key])
    if (found) return found
  }
  return null
}

const CATALOGS = [
  { name: 'author works', root: AUTHOR_WORKS_MESSAGE_ROOT, install: installAuthorWorksMessages, en: AUTHOR_WORKS_EN, fr: AUTHOR_WORKS_FR },
  { name: 'bulk request', root: BULK_REQUEST_MESSAGE_ROOT, install: installBulkRequestMessages, en: BULK_REQUEST_EN, fr: BULK_REQUEST_FR },
  { name: 'discover', root: DISCOVER_MESSAGE_ROOT, install: installDiscoverMessages, en: DISCOVER_EN, fr: DISCOVER_FR },
  { name: 'goodreads', root: GOODREADS_MESSAGE_ROOT, install: installGoodreadsMessages, en: GOODREADS_EN, fr: GOODREADS_FR },
  { name: 'read-along marks', root: READ_ALONG_MARKS_ROOT, install: installReadAlongMarksMessages, en: MARKS_EN, fr: MARKS_FR },
  { name: 'reader comfort', root: READER_COMFORT_ROOT, install: installReaderComfortMessages, en: COMFORT_EN, fr: COMFORT_FR },
  { name: 'release wish', root: RELEASE_WISH_MESSAGE_ROOT, install: installReleaseWishMessages, en: RELEASE_WISH_EN, fr: RELEASE_WISH_FR },
]

afterEach(() => {
  locale.value = 'en'
})

describe('feature catalogs', () => {
  it.each(CATALOGS)('$name follows a language switch made after the first screen that used it has closed', async ({ root, install, en, fr }) => {
    const leaf = differingLeaf(en, fr)
    expect(leaf).not.toBeNull()
    const key = `${root}.${leaf!.path}`
    const first = mount(
      defineComponent({
        setup() {
          install()
          return () => null
        },
      }),
    )
    expect(i18n.global.t(key)).toBe(leaf!.en)
    first.unmount()

    locale.value = 'fr'
    await nextTick()

    expect(i18n.global.t(key)).toBe(leaf!.fr)
  })
})
