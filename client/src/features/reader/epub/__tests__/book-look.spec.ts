import { describe, expect, it } from 'vitest'
import { COMFORT_FONTS } from '@bookorbit/types'
import { activeSpacingPreset, comfortPreset } from '../../comfort/lib/presets'
import { hasBookStyleKeys, oldPresetImprint, oldPresetPageKeys } from '../lib/book-look'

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

describe('look an old preset saved on a book', () => {
  const dyslexiaLook = {
    fontFamily: stack('opendyslexic'),
    fontWeight: 400,
    fontStyle: 'normal',
    fontSize: 22,
    lineHeight: 1.8,
    letterSpacing: 0.05,
    wordSpacing: 0.15,
    paragraphSpacing: 1,
    justify: false,
    hyphenate: false,
  }
  const adhdLook = { fontFamily: stack('atkinson-next'), fontWeight: 400, fontStyle: 'normal', lineHeight: 1.7, justify: false }

  it("finds each version of the old Dyslexia preset, with its page, and leaves the reader's other keys out", () => {
    expect(oldPresetImprint({ ...dyslexiaLook, footerDisplayMode: 1 })).toEqual({ preset: 'dyslexia', keys: Object.keys(dyslexiaLook) })
    expect(oldPresetImprint({ ...dyslexiaLook, wordSpacing: 0.2 })?.preset).toBe('dyslexia')
    expect(oldPresetImprint({ ...dyslexiaLook, wordSpacing: 0.2, themeName: 'cream', isDark: false })).toEqual({
      preset: 'dyslexia',
      keys: [...Object.keys(dyslexiaLook), 'themeName', 'isDark'],
    })
  })

  it('finds the old ADHD preset', () => {
    expect(oldPresetImprint({ ...adhdLook, maxColumnCount: 1 })).toEqual({ preset: 'adhd', keys: Object.keys(adhdLook) })
  })

  it.each([
    ['a value changed since', { ...dyslexiaLook, lineHeight: 2 }],
    ['a value missing', { ...adhdLook, justify: undefined }],
    ['a text size below the preset minimum', { ...dyslexiaLook, fontSize: 18 }],
    ['another font', { ...adhdLook, fontFamily: 'Georgia, serif' }],
    ['nothing saved', null],
  ])('finds nothing with %s', (_label, delta) => {
    expect(oldPresetImprint(delta as Record<string, unknown> | null)).toBeNull()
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
