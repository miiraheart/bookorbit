import { describe, expect, it } from 'vitest'
import { DEFAULT_PHONE_TABS, PHONE_TAB_LIMIT, chosenPhoneTabs, parsePhoneNav } from './phone-tabs'

describe('phone tab bar choices', () => {
  it('shows the bar with the default tabs until she chooses', () => {
    expect(parsePhoneNav(undefined)).toEqual({ enabled: true, tabs: [] })
    expect(chosenPhoneTabs(parsePhoneNav(null), ['dashboard', 'libraries', 'search', 'next-up', 'discover'])).toEqual([...DEFAULT_PHONE_TABS])
  })

  it('keeps her order, at most four, and fills a tab she may no longer see from the defaults', () => {
    const prefs = parsePhoneNav({ enabled: true, tabs: ['discover', 'jobs', 'search', 'statistics'] })
    expect(chosenPhoneTabs(prefs, ['dashboard', 'libraries', 'search', 'next-up', 'discover', 'statistics'])).toEqual([
      'discover',
      'search',
      'statistics',
      'dashboard',
    ])
    expect(chosenPhoneTabs(prefs, ['dashboard', 'libraries', 'search', 'next-up', 'discover', 'statistics'])).toHaveLength(PHONE_TAB_LIMIT)
  })

  it('reads a stored choice safely: strings only, no repeats, unknown ids kept for a newer app', () => {
    expect(parsePhoneNav({ enabled: false, tabs: ['a', 'a', 3, 'b', 'c', 'd', 'e'] })).toEqual({ enabled: false, tabs: ['a', 'b', 'c', 'd'] })
    expect(parsePhoneNav({ tabs: 'dashboard' })).toEqual({ enabled: true, tabs: [] })
    expect(parsePhoneNav('nope')).toEqual({ enabled: true, tabs: [] })
  })

  it('never shows fewer tabs than it can fill', () => {
    expect(chosenPhoneTabs(parsePhoneNav({ tabs: [] }), ['dashboard', 'search'])).toEqual(['dashboard', 'search'])
  })
})
