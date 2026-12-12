import { describe, expect, it } from 'vitest'
import { i18n } from '@/i18n'
import { EN as ACTIVITY_EN } from '../i18n/en'
import { FR as ACTIVITY_FR } from '../i18n/fr'
import { ACTIVITY_MESSAGE_ROOT, mergeActivityMessages } from '../i18n'
import { JOB_TYPES_EN, JOB_TYPES_FR } from '../i18n/job-types'
import { EN as ROUTE_EN } from '@/features/book-requests/i18n/en'
import { FR as ROUTE_FR } from '@/features/book-requests/i18n/fr'
import { RELEASE_ROUTE_MESSAGE_ROOT, mergeReleaseRouteMessages } from '@/features/book-requests/i18n'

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

describe('fork catalogs for activity and release routes', () => {
  it('carry the same keys in English and French', () => {
    expect(Object.keys(ACTIVITY_FR).sort()).toEqual(Object.keys(ACTIVITY_EN).sort())
    expect(Object.keys(ROUTE_FR).sort()).toEqual(Object.keys(ROUTE_EN).sort())
    expect(JSON.stringify(Object.keys(JOB_TYPES_FR['book-complete'].phases))).toBe(JSON.stringify(Object.keys(JOB_TYPES_EN['book-complete'].phases)))
  })

  it('compile and read in French, plurals included', () => {
    mergeActivityMessages('fr')
    mergeReleaseRouteMessages('fr')
    inFrench(() => {
      expect(t(`${ACTIVITY_MESSAGE_ROOT}.failed`, { count: 2 })).toBe('2 tâches en échec depuis 24 h')
      expect(t('jobsArea.types.discover-refresh.completedFailed', { count: 1 })).toBe('Découvrir rempli, 1 liste n’a pas pu être lue.')
      expect(t(`${RELEASE_ROUTE_MESSAGE_ROOT}.sendToClient`, { client: 'qBittorrent', source: 'C411' })).toBe('Envoyer à qBittorrent depuis C411')
    })
  })
})
