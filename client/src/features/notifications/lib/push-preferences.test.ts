import { describe, expect, it } from 'vitest'
import { mergePushPreferences, pushSwitchesChanged, resolvePushSwitches } from './push-preferences'

describe('push preferences', () => {
  it('shows the category defaults when nothing is stored, watches included', () => {
    const switches = resolvePushSwitches(undefined)
    expect(switches.bookRequests).toBe(true)
    expect(switches.watches).toBe(true)
    expect(switches.scanning).toBe(false)
  })

  it('shows stored choices and ignores junk', () => {
    const switches = resolvePushSwitches({ scanning: true, bookRequests: 'yes' as unknown as boolean })
    expect(switches.scanning).toBe(true)
    expect(switches.bookRequests).toBe(true)
  })

  it('keeps every stored choice when another switch moves', () => {
    const stored = { scanning: true, email: false }
    const switches = { ...resolvePushSwitches(stored), metadata: true }

    expect(mergePushPreferences(stored, switches)).toEqual({ scanning: true, email: false, metadata: true })
  })

  it('leaves untouched categories out, so they keep following their defaults', () => {
    expect(mergePushPreferences({}, resolvePushSwitches({}))).toEqual({})
  })

  it('records turning a default-on category off, and back on explicitly', () => {
    const off = mergePushPreferences({}, { ...resolvePushSwitches({}), watches: false })
    expect(off).toEqual({ watches: false })
    expect(mergePushPreferences(off, { ...resolvePushSwitches(off), watches: true })).toEqual({ watches: true })
  })

  it('notices a change only when a switch differs from what is stored', () => {
    const stored = { scanning: true }
    expect(pushSwitchesChanged(stored, resolvePushSwitches(stored))).toBe(false)
    expect(pushSwitchesChanged(stored, { ...resolvePushSwitches(stored), scanning: false })).toBe(true)
  })
})
