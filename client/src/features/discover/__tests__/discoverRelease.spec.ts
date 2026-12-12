import type { Ref } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import { i18n } from '@/i18n'
import { formatRelease, isUpcoming } from '../lib/discoverItem'

const locale = i18n.global.locale as unknown as Ref<string>
const before = locale.value

afterEach(() => {
  locale.value = before
})

describe('announced release dates', () => {
  it('writes the day, or the month alone, as the reader locale does', () => {
    locale.value = 'fr'
    expect(formatRelease('2027-01-12')).toBe('12 janvier 2027')
    expect(formatRelease('2027-01')).toBe('janvier 2027')
    locale.value = 'en'
    expect(formatRelease('2027-01-12')).toBe('January 12, 2027')
    expect(formatRelease(null)).toBeNull()
    expect(formatRelease('2027')).toBeNull()
  })

  it('counts a day after today, or this month or later, as still to come', () => {
    const now = new Date(2026, 11, 12, 10)
    expect(isUpcoming('2026-12-13', now)).toBe(true)
    expect(isUpcoming('2026-12-12', now)).toBe(false)
    expect(isUpcoming('2026-12', now)).toBe(true)
    expect(isUpcoming('2026-11', now)).toBe(false)
    expect(isUpcoming(null, now)).toBe(false)
  })
})
