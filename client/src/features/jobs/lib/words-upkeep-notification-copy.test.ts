import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { NotificationType } from '@bookorbit/types'
import { i18n, loadLocaleMessages } from '@/i18n'
import { wordsUpkeepNotificationCopy } from './words-upkeep-notification-copy'

function copy(meta: Record<string, unknown> | null, locale: 'en' | 'fr' = 'en', type: string = NotificationType.WordsLookupsFailing) {
  i18n.global.locale.value = locale
  const t = (key: string) => i18n.global.t(key)
  const te = (key: string) => i18n.global.te(key)
  return wordsUpkeepNotificationCopy({ type, meta }, t, te)
}

describe('words upkeep notification copy', () => {
  beforeAll(() => loadLocaleMessages('fr'))
  afterEach(() => {
    i18n.global.locale.value = 'en'
  })

  it('words a failing Reverso check with the Jobs reason, in the reader language', () => {
    expect(copy({ runId: 3, code: 'unavailable' })).toEqual({
      title: 'Words: Reverso lookups failing',
      message: 'Reverso did not answer as expected. Saved words still work; lookups are paused and retried.',
    })
    expect(copy({ runId: 3, code: 'no-translation' }, 'fr')).toEqual({
      title: 'Mots : les recherches Reverso échouent',
      message: "Reverso a répondu sans traduction pour un mot qu'il connaît toujours.",
    })
  })

  it('falls back to the plain failure for an unknown code, and leaves every other type alone', () => {
    expect(copy({ code: 'something-new' })?.message).toBe('The upkeep stopped on an error.')
    expect(copy(null)?.message).toBe('The upkeep stopped on an error.')
    expect(copy({ code: 'unavailable' }, 'en', NotificationType.BulkRunFailed)).toBeNull()
  })
})
