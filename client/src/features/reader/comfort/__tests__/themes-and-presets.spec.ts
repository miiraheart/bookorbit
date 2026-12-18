import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { COMFORT_FONTS, EPUB_FONT_SIZE_MAX, EPUB_FONT_SIZE_MIN, EPUB_READER_DEFAULTS, findComfortFont } from '@bookorbit/types'
import { comfortThemes } from '../../epub/constants/themes'
import { contrastRatio, meetsTextContrast } from '../lib/contrast'
import { customThemeToTheme, newCustomThemeId, resolveTheme } from '../lib/custom-themes'
import { activeSpacingPreset, comfortPreset, nextFontSize, SPACING_PRESETS } from '../lib/presets'
import { comfortFontFaceCssFor } from '@/lib/comfort-fonts'
import CustomThemeEditor from '../components/CustomThemeEditor.vue'
import ReaderThemeGrid from '../components/ReaderThemeGrid.vue'
import { resetCustomThemes, useCustomThemes } from '../composables/useCustomThemes'

afterEach(() => {
  resetCustomThemes()
  localStorage.clear()
})

describe('contrast check', () => {
  it('measures WCAG contrast', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5)
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2)
    expect(meetsTextContrast('#777777', '#ffffff')).toBe(false)
    expect(meetsTextContrast('#767676', '#ffffff')).toBe(true)
  })

  it.each(comfortThemes.flatMap((theme) => [`${theme.name}:light`, `${theme.name}:dark`]))('keeps text and links at AA in %s', (key) => {
    const [name, mode] = key.split(':') as [string, 'light' | 'dark']
    const palette = comfortThemes.find((theme) => theme.name === name)![mode]
    expect(contrastRatio(palette.fg, palette.bg)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(palette.link, palette.bg)).toBeGreaterThanOrEqual(4.5)
  })

  it('warns in the editor when text and page are too close, and clears the warning once they are readable', async () => {
    const wrapper = mount(CustomThemeEditor, { props: { themeName: 'default' } })
    await wrapper.get('button').trigger('click')
    const inputs = wrapper.findAll('input[type="color"]')
    await inputs[1]!.setValue('#b0a89a')
    expect(wrapper.get('[data-contrast]').attributes('data-contrast')).toBe('low')
    expect(wrapper.get('[data-contrast]').text()).toContain('4.5:1')
    await inputs[1]!.setValue('#1a1a1a')
    expect(wrapper.get('[data-contrast]').attributes('data-contrast')).toBe('ok')

    await wrapper.get('form').trigger('submit')
    const saved = useCustomThemes().themes.value
    expect(saved).toHaveLength(1)
    expect(saved[0]!.fg).toBe('#1a1a1a')
    expect(wrapper.emitted('select')![0]![0]).toEqual({ themeName: `custom:${saved[0]!.id}` })
  })
})

describe('custom themes', () => {
  const calm = { id: 'calm', name: 'Calm', bg: '#101820', fg: '#e8e2d0', link: '#8ab8ee', highlight: '#ffd54f' }

  it('resolves a stored custom theme name, and falls back for a deleted one', () => {
    expect(resolveTheme('custom:calm', [calm]).light).toEqual({ fg: '#e8e2d0', bg: '#101820', link: '#8ab8ee' })
    expect(resolveTheme('custom:gone', [calm]).name).toBe('default')
    expect(resolveTheme('pale-blue', []).name).toBe('pale-blue')
  })

  it('switches a dark custom page to dark mode and keeps its highlight', () => {
    expect(customThemeToTheme(calm)).toMatchObject({ forceDark: true, highlight: '#ffd54f', label: 'Calm' })
    expect(newCustomThemeId([{ ...calm, id: 't-a-zzzz' }], 10, 'zzzz')).toBe('t-a-zzzz-1')
    expect(newCustomThemeId([], 10, 'abcd')).not.toBe(newCustomThemeId([], 10, 'wxyz'))
    expect(newCustomThemeId([])).toMatch(/^t-[a-z0-9]+-[a-z0-9]{4}$/)
  })

  it('turns the reader dark when a dark custom page is saved in the editor, as picking it in the grid does', async () => {
    const wrapper = mount(CustomThemeEditor, { props: { themeName: 'default' } })
    await wrapper.get('button').trigger('click')
    await wrapper.findAll('input[type="color"]')[0]!.setValue('#101820')
    await wrapper.findAll('input[type="color"]')[1]!.setValue('#e8e2d0')
    await wrapper.get('form').trigger('submit')

    const saved = useCustomThemes().themes.value
    expect(wrapper.emitted('select')![0]![0]).toEqual({ themeName: `custom:${saved[0]!.id}`, isDark: true })
    const grid = mount(ReaderThemeGrid, { props: { themeName: 'default', isDark: false, customThemes: [{ ...calm, id: saved[0]!.id }] } })
    await grid.get(`[data-theme-name="custom:${saved[0]!.id}"]`).trigger('click')
    expect(grid.emitted('select')![0]![0]).toEqual(wrapper.emitted('select')![0]![0])
  })

  it('shows Default as chosen when the chosen custom page colour no longer exists', () => {
    const grid = mount(ReaderThemeGrid, { props: { themeName: 'custom:t-gone-aaaa', isDark: false, customThemes: [calm] } })
    expect(grid.get('[data-theme-name="default"]').attributes('aria-pressed')).toBe('true')
    expect(grid.findAll('[aria-pressed="true"]')).toHaveLength(1)
  })
})

describe('presets and sizes', () => {
  it('sets the dyslexia values: OpenDyslexic, larger text, spacing, left aligned', () => {
    const preset = comfortPreset('dyslexia', { fontSize: 16 })
    expect(findComfortFont(preset.look.fontFamily)?.id).toBe('opendyslexic')
    expect(preset.look).toMatchObject({ fontSize: 20, justify: false, hyphenate: false, letterSpacing: 0.05, wordSpacing: 0.15 })
    expect(preset.comfort).toMatchObject({ plainAlignment: true })
    expect(comfortPreset('dyslexia', { fontSize: 40 }).look.fontSize).toBe(40)
  })

  it('sets the ADHD values: Atkinson, line focus, bold word starts', () => {
    const preset = comfortPreset('adhd', { fontSize: 18 })
    expect(findComfortFont(preset.look.fontFamily)?.id).toBe('atkinson-next')
    expect(preset.comfort).toMatchObject({ lineFocus: true, bionicReading: true })
    expect(preset.look).not.toHaveProperty('fontSize')
  })

  it.each(['dyslexia', 'adhd'] as const)('keeps the page colour and dark mode a reader chose when the %s preset is applied', (id) => {
    const reading = { ...EPUB_READER_DEFAULTS, themeName: 'sepia', isDark: true }
    const preset = comfortPreset(id, reading)
    expect(preset.look).not.toHaveProperty('isDark')
    expect(preset.look).not.toHaveProperty('themeName')
    expect({ ...reading, ...preset.look }).toMatchObject({ themeName: 'sepia', isDark: true })
  })

  it('reaches 72 in growing steps and clamps there', () => {
    let size = 16
    let taps = 0
    while (size < EPUB_FONT_SIZE_MAX) {
      size = nextFontSize(size, 1, EPUB_FONT_SIZE_MIN, EPUB_FONT_SIZE_MAX)
      taps++
    }
    expect(size).toBe(72)
    expect(taps).toBeLessThan(30)
    expect(nextFontSize(72, 1, EPUB_FONT_SIZE_MIN, EPUB_FONT_SIZE_MAX)).toBe(72)
    expect(nextFontSize(70, 1, EPUB_FONT_SIZE_MIN, EPUB_FONT_SIZE_MAX)).toBe(72)
    expect(nextFontSize(24, -1, EPUB_FONT_SIZE_MIN, EPUB_FONT_SIZE_MAX)).toBe(23)
    expect(nextFontSize(6, -1, EPUB_FONT_SIZE_MIN, EPUB_FONT_SIZE_MAX)).toBe(6)
  })

  it('names the spacing preset the current values match', () => {
    expect(activeSpacingPreset(SPACING_PRESETS.wide)).toBe('wide')
    expect(activeSpacingPreset({ letterSpacing: null, wordSpacing: null })).toBe('off')
    expect(activeSpacingPreset({ letterSpacing: 0.03, wordSpacing: null })).toBeNull()
  })
})

describe('comfort fonts', () => {
  it('declares only the chosen family, with absolute URLs', () => {
    const css = comfortFontFaceCssFor(COMFORT_FONTS.find((font) => font.id === 'lexend')!.stack, 'https://books.example')
    expect(css).toContain("font-family: 'BoComfortLexend'")
    expect(css).toContain("url('https://books.example/fonts/comfort/lexend-latin-normal.woff2')")
    expect(css).not.toContain('opendyslexic')
    expect(comfortFontFaceCssFor('serif')).toBe('')
    expect(new Set(COMFORT_FONTS.map((font) => font.licence))).toEqual(new Set(['OFL-1.1']))
  })
})
