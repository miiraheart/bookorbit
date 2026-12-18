import { describe, expect, it } from 'vitest'
import { i18n } from '@/i18n'
import { EN as ACTIVITY_EN } from '../i18n/en'
import { FR as ACTIVITY_FR } from '../i18n/fr'
import { ACTIVITY_MESSAGE_ROOT, mergeActivityMessages } from '../i18n'

function inFrench<T>(read: () => T): T {
  const locale = i18n.global.locale as unknown as { value: string }
  const previous = locale.value
  locale.value = 'fr'
  try {
    return read()
  } finally {
    locale.value = previous
  }
}

const t = (key: string, params: Record<string, unknown> = {}) => i18n.global.t(key, params)

describe('fork catalog for activity', () => {
  it('carry the same keys in English and French', () => {
    expect(Object.keys(ACTIVITY_FR).sort()).toEqual(Object.keys(ACTIVITY_EN).sort())
  })

  it('compile and read in French, plurals included', () => {
    mergeActivityMessages('fr')
    inFrench(() => {
      expect(t(`${ACTIVITY_MESSAGE_ROOT}.failed`, { count: 2 })).toBe('2 tâches en échec depuis 24 h')
      expect(t(`${ACTIVITY_MESSAGE_ROOT}.discoverLists`, { count: 1 })).toBe('1 liste lue')
    })
  })
})
