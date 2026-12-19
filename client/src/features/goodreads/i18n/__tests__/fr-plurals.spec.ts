import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { WritableComputedRef } from 'vue'
import type { Locale } from '@bookorbit/types'
import { i18n } from '@/i18n'
import { GOODREADS_MESSAGE_ROOT, mergeGoodreadsMessages } from '..'

const locale = i18n.global.locale as WritableComputedRef<Locale>
const before = locale.value
const t = (key: string, params: Record<string, unknown>) => i18n.global.t(`${GOODREADS_MESSAGE_ROOT}.${key}`, params)

beforeAll(() => {
  mergeGoodreadsMessages('fr')
  locale.value = 'fr'
})

afterAll(() => {
  locale.value = before
})

describe('Goodreads French counts', () => {
  it('agree with one and with many', () => {
    expect(t('newCount', { count: 1 })).toBe('1 nouveau')
    expect(t('newCount', { count: 3 })).toBe('3 nouveaux')
    expect(t('syncDone', { count: 1 })).toBe('Synchronisation Goodreads terminée : 1 nouveau')
    expect(t('selected', { count: 1 })).toBe('1 sélectionné')
    expect(t('selected', { count: 2 })).toBe('2 sélectionnés')
    expect(t('readAlongPair.swap', { count: 1 })).toBe('Changer (1 correspondance)')
    expect(t('bulkRequested', { requested: 1, owned: 0, already: 2, failed: 0, held: 0 })).toBe(
      '1 demandé. Ignorés : 0 déjà dans la bibliothèque, 2 déjà demandés.',
    )
    expect(t('bulkCancelled', { cancelled: 1, owned: 0, notCancellable: 0, failed: 0 })).toBe(
      '1 annulée. Ignorés : 0 dans la bibliothèque, 0 sans demande à annuler.',
    )
  })
})
