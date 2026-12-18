import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fontCssFamilyGroupName, type EpubReaderSettings } from '@bookorbit/types'
import EbookSettings from '../EbookSettings.vue'

const readerSettingsMock = vi.hoisted(() => ({
  effective: {
    __v_isRef: true,
    value: {
      themeName: 'default',
      isDark: false,
      fontFamily: null,
      fontWeight: 400,
      fontStyle: 'normal',
      fontSize: 16,
      lineHeight: 1.5,
      paragraphSpacing: 0,
      letterSpacing: null,
      wordSpacing: null,
      textIndent: null,
      maxColumnCount: 2,
      gap: 0.05,
      maxInlineSize: 720,
      maxBlockSize: 1440,
      justify: true,
      hyphenate: true,
      flow: 'paginated',
      overrideBookFormatting: true,
      footerDisplayMode: 0,
      fixedLayoutSpread: 'auto',
    } as EpubReaderSettings,
  },
  load: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  refresh: vi.fn<(reportFailure?: boolean) => Promise<void>>().mockResolvedValue(undefined),
  update: vi.fn<(patch: Partial<EpubReaderSettings>) => void>(),
  reset: vi.fn<() => void>(),
}))

const customFontsMock = vi.hoisted(() => ({
  families: { __v_isRef: true, value: [] },
  visibleServerFamilies: { __v_isRef: true, value: [] },
  fonts: { __v_isRef: true, value: [] },
  serverFonts: { __v_isRef: true, value: [] },
  hiddenServerFamilies: { __v_isRef: true, value: [] },
  generateFontFaceCSS: vi.fn<() => string>().mockReturnValue(''),
  cssFamilyAvailable: vi.fn<() => boolean>().mockReturnValue(true),
  fetchAllFonts: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
}))

vi.mock('@/features/reader/shared/composables/useReaderSettings', () => ({
  useReaderDefaultSettings: () => readerSettingsMock,
}))

vi.mock('@/features/reader/epub/composables/useCustomFonts', () => ({
  useCustomFonts: () => customFontsMock,
}))

describe('EbookSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    readerSettingsMock.effective.value.fontFamily = null
    readerSettingsMock.effective.value.fontWeight = 400
    readerSettingsMock.effective.value.fontStyle = 'normal'
    readerSettingsMock.effective.value.letterSpacing = null
    readerSettingsMock.effective.value.wordSpacing = null
    readerSettingsMock.effective.value.textIndent = null
    customFontsMock.cssFamilyAvailable.mockReturnValue(true)
    customFontsMock.fetchAllFonts.mockResolvedValue(undefined)
  })

  it('turns a preset on for the account from the settings page, after reading the latest copy', async () => {
    const wrapper = mount(EbookSettings)
    await flushPromises()
    await wrapper.get('[data-preset="dyslexia"]').trigger('click')
    await flushPromises()
    expect(readerSettingsMock.refresh).toHaveBeenCalledWith(false)
    expect(readerSettingsMock.refresh.mock.invocationCallOrder[0]!).toBeLessThan(readerSettingsMock.update.mock.invocationCallOrder[0]!)
    const patch = readerSettingsMock.update.mock.calls[0]![0]
    expect(patch).toMatchObject({
      lineHeight: 1.8,
      plainAlignment: true,
      comfortPresetDyslexia: { order: 1, keys: { lineHeight: { before: 1.5, set: 1.8 } } },
    })
  })

  it('keeps the custom page colours through a reset of the settings', async () => {
    const before = { ...readerSettingsMock.effective.value }
    const calm = { id: 'calm-1', name: 'Calm', bg: '#f4efe4', fg: '#2b2620', link: '#1f5f8b', highlight: '#ffd54f' }
    readerSettingsMock.effective.value = { ...before, customThemes: [calm] } as EpubReaderSettings
    readerSettingsMock.reset.mockImplementation(() => {
      readerSettingsMock.effective.value = { ...before }
    })
    const wrapper = mount(EbookSettings)
    await flushPromises()
    await wrapper.get('[data-testid="settings-reset-action"] button').trigger('click')
    await flushPromises()
    expect(readerSettingsMock.reset).toHaveBeenCalledTimes(1)
    expect(readerSettingsMock.update).toHaveBeenCalledWith(expect.objectContaining({ customThemes: [calm] }))
    readerSettingsMock.effective.value = before
  })

  it('keeps the presets that were on through a reset of the settings', async () => {
    const before = { ...readerSettingsMock.effective.value }
    readerSettingsMock.effective.value = {
      ...before,
      lineFocus: true,
      bionicReading: true,
      comfortPresetAdhd: { order: 1, keys: { lineFocus: { before: false, set: true }, bionicReading: { before: false, set: true } } },
    } as EpubReaderSettings
    readerSettingsMock.reset.mockImplementation(() => {
      readerSettingsMock.effective.value = { ...before }
    })
    const wrapper = mount(EbookSettings)
    await flushPromises()
    await wrapper.get('[data-testid="settings-reset-action"] button').trigger('click')
    await flushPromises()
    expect(readerSettingsMock.reset).toHaveBeenCalledTimes(1)
    expect(readerSettingsMock.update).toHaveBeenCalledWith(
      expect.objectContaining({ lineFocus: true, bionicReading: true, comfortPresetAdhd: expect.objectContaining({ order: 1 }) }),
    )
    readerSettingsMock.effective.value = before
  })

  it('places one reset action at the end of the settings form', async () => {
    const wrapper = mount(EbookSettings, { props: { embedded: true } })
    await flushPromises()

    const resetAction = wrapper.get('[data-testid="settings-reset-action"]')
    const resetButtons = wrapper.findAll('button').filter((button) => button.text() === 'Reset to defaults')

    expect(resetButtons).toHaveLength(1)
    expect(wrapper.element.lastElementChild).toBe(resetAction.element)

    await resetButtons[0]!.trigger('click')
    expect(readerSettingsMock.reset).toHaveBeenCalledOnce()
  })

  it('associates the new font style select with its visible label', async () => {
    const wrapper = mount(EbookSettings, { props: { embedded: true } })
    await flushPromises()

    const select = wrapper.get('select[id^="ebook-font-style-"]')
    expect(wrapper.get(`label[for="${select.attributes('id')}"]`).text()).toBe('Font style')
  })

  it('shows and updates the paragraph spacing default', async () => {
    const wrapper = mount(EbookSettings, { props: { embedded: true } })
    await flushPromises()

    const slider = wrapper.get('input[id^="ebook-paragraph-spacing-"]')
    expect(wrapper.get(`label[for="${slider.attributes('id')}"]`).text()).toBe('Paragraph spacing')
    expect(slider.attributes('aria-valuetext')).toBe('Book default')

    await slider.setValue('1.2')
    expect(readerSettingsMock.update).toHaveBeenCalledWith({
      paragraphSpacing: 1.2,
    })
  })

  it('switches typography defaults between publisher and custom values', async () => {
    const wrapper = mount(EbookSettings, { props: { embedded: true } })
    await flushPromises()

    const letterSource = wrapper.get('select[id^="ebook-letter-spacing-source-"]')
    expect((letterSource.element as HTMLSelectElement).value).toBe('book')

    await letterSource.setValue('custom')
    expect(readerSettingsMock.update).toHaveBeenCalledWith({
      letterSpacing: 0,
    })

    readerSettingsMock.effective.value.letterSpacing = 0.1
    const customized = mount(EbookSettings, { props: { embedded: true } })
    await flushPromises()
    const slider = customized.get('input[id^="ebook-letter-spacing-"]')
    expect(slider.attributes('aria-valuetext')).toBe('0.1 em')
    await slider.setValue('0.13')
    expect(readerSettingsMock.update).toHaveBeenCalledWith({
      letterSpacing: 0.13,
    })

    await customized.get('select[id^="ebook-letter-spacing-source-"]').setValue('book')
    expect(readerSettingsMock.update).toHaveBeenCalledWith({
      letterSpacing: null,
    })
  })

  it('waits for both font catalogs before resetting an unavailable saved family', async () => {
    readerSettingsMock.effective.value.fontFamily = fontCssFamilyGroupName('Removed')
    readerSettingsMock.effective.value.fontWeight = 1000
    readerSettingsMock.effective.value.fontStyle = 'italic'
    customFontsMock.cssFamilyAvailable.mockReturnValue(false)
    customFontsMock.fetchAllFonts.mockImplementation(async () => {
      expect(readerSettingsMock.update).not.toHaveBeenCalled()
    })

    mount(EbookSettings, { props: { embedded: true } })
    await flushPromises()

    expect(readerSettingsMock.update).toHaveBeenCalledWith({
      fontFamily: null,
      fontWeight: 700,
      fontStyle: 'italic',
    })
  })

  it('lists the easy-reading fonts, so a preset font shows as picked', async () => {
    readerSettingsMock.effective.value.fontFamily = 'BoComfortLexend, sans-serif'
    const wrapper = mount(EbookSettings, { props: { embedded: true } })
    await flushPromises()

    const select = wrapper.findAll('select').find((candidate) => candidate.find('optgroup').exists())!
    const group = select.findAll('optgroup').find((candidate) => candidate.attributes('label') === 'Easy-reading fonts')
    expect(group?.findAll('option').map((option) => option.text())).toEqual(['OpenDyslexic', 'Atkinson Hyperlegible Next', 'Lexend', 'Inter'])
    expect((select.element as HTMLSelectElement).value).toBe('BoComfortLexend, sans-serif')
  })

  it('shows a saved style an easy-reading font cannot draw as the nearest one it can, without saving anything', async () => {
    readerSettingsMock.effective.value.fontFamily = 'BoComfortLexend, sans-serif'
    readerSettingsMock.effective.value.fontStyle = 'italic'
    const wrapper = mount(EbookSettings, { props: { embedded: true } })
    await flushPromises()

    expect(readerSettingsMock.update).not.toHaveBeenCalled()
    const styles = wrapper.get('#' + wrapper.get('label.settings-label[for]').attributes('for')).element as HTMLSelectElement
    expect(styles.selectedOptions[0]?.textContent?.trim()).toBe('Regular')
  })

  it('offers no italic for an easy-reading font that ships none', async () => {
    readerSettingsMock.effective.value.fontFamily = 'BoComfortLexend, sans-serif'
    const wrapper = mount(EbookSettings, { props: { embedded: true } })
    await flushPromises()

    const styles = wrapper.get('#' + wrapper.get('label.settings-label[for]').attributes('for'))
    const labels = styles.findAll('option').map((option) => option.text())
    expect(labels.length).toBeGreaterThan(0)
    expect(labels.some((label) => /italic/i.test(label))).toBe(false)
  })

  it('names every switch and slider, and marks the chosen flow, spread and theme', async () => {
    const wrapper = mount(EbookSettings, { props: { embedded: true }, attachTo: document.body })
    await flushPromises()

    const nameOf = (el: Element) => {
      const labelledBy = el.getAttribute('aria-labelledby')
      if (labelledBy)
        return labelledBy
          .split(' ')
          .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
          .join(' ')
      if (el.getAttribute('aria-label')) return el.getAttribute('aria-label')
      return el.id ? (document.querySelector(`label[for="${el.id}"]`)?.textContent?.trim() ?? '') : ''
    }
    const unnamed = wrapper.findAll('[role="switch"], input[type="range"]').filter((control) => !nameOf(control.element))
    expect(unnamed.map((control) => control.html().slice(0, 80))).toEqual([])

    const pressed = (text: string) =>
      wrapper
        .findAll('button')
        .find((button) => button.text() === text)!
        .attributes('aria-pressed')
    expect(pressed('Paginated')).toBe('true')
    expect(pressed('Scrolled')).toBe('false')
    expect(pressed('Book default')).toBe('true')
    expect(pressed('Single page')).toBe('false')
    const themeButtons = wrapper.findAll('[data-theme-option]')
    expect(themeButtons.length).toBeGreaterThan(1)
    expect(themeButtons.filter((button) => button.attributes('aria-pressed') === 'true')).toHaveLength(1)
    for (const button of [...themeButtons, ...wrapper.findAll('button[aria-pressed]')]) {
      expect(button.attributes('type')).toBe('button')
      expect(button.attributes('class')).toMatch(/focus-visible:(ring-2|outline-2)/)
    }
    wrapper.unmount()
  })

  it('gives every button a type and a visible keyboard focus', async () => {
    const wrapper = mount(EbookSettings, { props: { embedded: true } })
    await flushPromises()
    const buttons = wrapper.findAll('button')
    expect(buttons.length).toBeGreaterThan(4)
    const missing = buttons
      .filter(
        (button) =>
          button.attributes('type') !== 'button' || !/focus(-visible)?:(ring-2|ring-\[3px\]|outline-2)/.test(button.attributes('class') ?? ''),
      )
      .map((button) => button.attributes('aria-label') ?? (button.text() || button.html().slice(0, 120)))
    expect(missing).toEqual([])
  })
})
