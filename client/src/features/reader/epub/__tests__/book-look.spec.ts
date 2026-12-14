import { describe, expect, it } from 'vitest'
import { COMFORT_FONTS } from '@bookorbit/types'
import { activeSpacingPreset, comfortPreset } from '../../comfort/lib/presets'
import { hasBookStyleKeys, oldPresetPageKeys } from '../lib/book-look'

const stack = (id: string) => COMFORT_FONTS.find((font) => font.id === id)!.stack

describe('book styles', () => {
  it('counts typography and layout as replacing the book styles, and page colour, footer and aids as not', () => {
    expect(hasBookStyleKeys({ fontSize: 20 })).toBe(true)
    expect(hasBookStyleKeys({ flow: 'scrolled' })).toBe(true)
    expect(hasBookStyleKeys({ isDark: true, themeName: 'sepia' })).toBe(false)
    expect(hasBookStyleKeys({ footerDisplayMode: 2 })).toBe(false)
    expect(hasBookStyleKeys({ lineFocus: true, maxLineChars: 65 })).toBe(false)
    expect(hasBookStyleKeys(null)).toBe(false)
  })
})

describe('page keys an old preset left on a book', () => {
  it('finds the exact imprint of the old Dyslexia and ADHD presets', () => {
    expect(oldPresetPageKeys({ themeName: 'cream', isDark: false, fontFamily: stack('opendyslexic'), fontSize: 20 })).toEqual(['themeName', 'isDark'])
    expect(oldPresetPageKeys({ themeName: 'pale-blue', isDark: false, fontFamily: stack('atkinson-next') })).toEqual(['themeName', 'isDark'])
  })

  it.each([
    ['cream chosen in dark mode', { themeName: 'cream', isDark: true, fontFamily: stack('opendyslexic') }],
    ['cream with the ADHD font', { themeName: 'cream', isDark: false, fontFamily: stack('atkinson-next') }],
    ['pale blue with the book font', { themeName: 'pale-blue', isDark: false }],
    ['cream with another font', { themeName: 'cream', isDark: false, fontFamily: 'Georgia, serif' }],
    ['a light page without a theme', { isDark: false, fontFamily: stack('opendyslexic') }],
    ['nothing saved', null],
    ['the imprint marked as picked by the reader', { themeName: 'cream', isDark: false, fontFamily: stack('opendyslexic'), pageChosen: true }],
  ])('leaves %s alone, as the reader may have chosen it', (_label, delta) => {
    expect(oldPresetPageKeys(delta)).toEqual([])
  })
})

describe('preset spacing (F-13)', () => {
  it('leaves the spacing control on one of its choices after every preset that sets spacing', () => {
    const looks = (['dyslexia', 'adhd'] as const).map((id) => comfortPreset(id, { fontSize: 16 }).look)
    const spaced = looks.filter((look) => look.letterSpacing !== undefined || look.wordSpacing !== undefined)
    expect(spaced.length).toBeGreaterThan(0)
    for (const look of spaced)
      expect(activeSpacingPreset({ letterSpacing: look.letterSpacing ?? null, wordSpacing: look.wordSpacing ?? null })).not.toBeNull()
  })

  it('selects Wide after the Dyslexia preset', () => {
    expect(activeSpacingPreset(comfortPreset('dyslexia', { fontSize: 16 }).look as { letterSpacing: number; wordSpacing: number })).toBe('wide')
  })
})
