import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { WritableComputedRef } from 'vue'
import type { Locale } from '@bookorbit/types'
import { i18n } from '@/i18n'
import { GOODREADS_MESSAGE_ROOT, mergeGoodreadsMessages } from '..'

const locale = i18n.global.locale as WritableComputedRef<Locale>
const before = locale.value
const t = (key: string, params: Record<string, unknown>) => i18n.global.t(`${GOODREADS_MESSAGE_ROOT}.${key}`, params)

const requested = (counts: { requested: number; already: number }) => ({ owned: 0, failed: 0, held: 0, ...counts })
const cancelled = (count: number) => ({ cancelled: count, owned: 0, notCancellable: 0, failed: 0 })

afterAll(() => {
  locale.value = before
})

describe('Goodreads French counts', () => {
  beforeAll(() => {
    mergeGoodreadsMessages('fr')
    locale.value = 'fr'
  })

  it.each([
    ['newCount', { count: 1 }, '1 nouveau'],
    ['newCount', { count: 3 }, '3 nouveaux'],
    ['syncDone', { count: 0 }, 'Synchronisation Goodreads terminée : aucun nouveau livre'],
    ['syncDone', { count: 1 }, 'Synchronisation Goodreads terminée : 1 nouveau livre'],
    ['syncDone', { count: 4 }, 'Synchronisation Goodreads terminée : 4 nouveaux livres'],
    ['selected', { count: 1 }, '1 sélectionné'],
    ['selected', { count: 2 }, '2 sélectionnés'],
    ['readAlongPair.swap', { count: 1 }, 'Changer (1 correspondance)'],
    ['readAlongPair.swap', { count: 3 }, 'Changer (3 correspondances)'],
    ['bulkRequested', requested({ requested: 0, already: 0 }), '0 livre demandé. Sans changement : 0 déjà dans la bibliothèque, 0 déjà demandé.'],
    ['bulkRequested', requested({ requested: 1, already: 1 }), '1 livre demandé. Sans changement : 0 déjà dans la bibliothèque, 1 déjà demandé.'],
    ['bulkRequested', requested({ requested: 5, already: 2 }), '5 livres demandés. Sans changement : 0 déjà dans la bibliothèque, 2 déjà demandés.'],
    [
      'bulkRequested',
      { requested: 2, owned: 1, already: 0, failed: 1, held: 1 },
      '2 livres demandés. Sans changement : 1 déjà dans la bibliothèque, 0 déjà demandé. 1 en échec. 1 retenu : vous l’avez peut-être déjà.',
    ],
    ['bulkCancelled', cancelled(1), '1 demande annulée. Sans changement : 0 dans la bibliothèque, 0 sans demande à annuler.'],
    ['bulkCancelled', cancelled(3), '3 demandes annulées. Sans changement : 0 dans la bibliothèque, 0 sans demande à annuler.'],
  ])('%s with %o', (key, params, expected) => {
    expect(t(key, params)).toBe(expected)
  })
})

describe('Goodreads English counts', () => {
  beforeAll(() => {
    mergeGoodreadsMessages('en')
    locale.value = 'en'
  })

  it.each([
    ['syncDone', { count: 0 }, 'Goodreads sync finished: no new books'],
    ['syncDone', { count: 1 }, 'Goodreads sync finished: 1 new book'],
    ['syncDone', { count: 4 }, 'Goodreads sync finished: 4 new books'],
    ['readAlongPair.swap', { count: 2 }, 'Swap (2 matches)'],
  ])('%s with %o', (key, params, expected) => {
    expect(t(key, params)).toBe(expected)
  })
})
