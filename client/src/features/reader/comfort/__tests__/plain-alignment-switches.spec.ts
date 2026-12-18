import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { EPUB_COMFORT_DEFAULTS, type EpubReaderSettings } from '@bookorbit/types'
import ReaderSettingsPanel from '../../epub/components/ReaderSettingsPanel.vue'
import type { ReaderState } from '../../epub/composables/useReaderState'

const readerSettingsMock = vi.hoisted(() => ({
  effective: { __v_isRef: true, value: {} as EpubReaderSettings },
  load: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  update: vi.fn<() => void>(),
  reset: vi.fn<() => void>(),
}))

vi.mock('@/features/reader/shared/composables/useReaderSettings', () => ({
  useReaderDefaultSettings: () => readerSettingsMock,
}))

vi.mock('@/features/reader/epub/composables/useCustomFonts', () => ({
  useCustomFonts: () => ({
    families: { __v_isRef: true, value: [] },
    visibleServerFamilies: { __v_isRef: true, value: [] },
    fonts: { __v_isRef: true, value: [] },
    serverFonts: { __v_isRef: true, value: [] },
    hiddenServerFamilies: { __v_isRef: true, value: [] },
    generateFontFaceCSS: () => '',
    cssFamilyAvailable: () => true,
    fetchAllFonts: () => Promise.resolve(),
  }),
}))

const { default: EbookSettings } = await import('@/features/settings/EbookSettings.vue')

const look: ReaderState = {
  fontSize: 16,
  lineHeight: 1.5,
  paragraphSpacing: 0,
  letterSpacing: null,
  wordSpacing: null,
  textIndent: null,
  fontFamily: null,
  fontWeight: 400,
  fontStyle: 'normal',
  maxColumnCount: 2,
  gap: 0.05,
  maxInlineSize: 720,
  maxBlockSize: 1440,
  justify: true,
  hyphenate: true,
  isDark: false,
  themeName: 'default',
  flow: 'paginated',
  fixedLayoutSpread: 'auto',
}

const HOLD_TEXT = 'Off while "Left aligned, no hyphens" is on in Reading aids'

function switchesNear(wrapper: VueWrapper, labels: string[]) {
  return labels.map((label) => {
    const row = wrapper.findAll('div').filter((div) => div.text().startsWith(label) && div.find('[role="switch"]').exists())
    return row.at(-1)!.get('[role="switch"]')
  })
}

describe('justify and hyphenation while plain alignment is on', () => {
  it('shows both switches off and locked in the reader panel, and says why', () => {
    const wrapper = mount(ReaderSettingsPanel, {
      props: { state: look, comfort: { ...EPUB_COMFORT_DEFAULTS, plainAlignment: true }, toolbarPinnedByDefault: false, toolbarPinned: false },
    })

    for (const toggle of switchesNear(wrapper, ['Justify text', 'Hyphenation'])) {
      expect(toggle.attributes('aria-checked')).toBe('false')
      expect(toggle.attributes('disabled')).toBeDefined()
    }
    expect(wrapper.text()).toContain(HOLD_TEXT)
  })

  it('leaves both switches free once plain alignment is off', () => {
    const wrapper = mount(ReaderSettingsPanel, {
      props: { state: look, comfort: EPUB_COMFORT_DEFAULTS, toolbarPinnedByDefault: false, toolbarPinned: false },
    })

    for (const toggle of switchesNear(wrapper, ['Justify text', 'Hyphenation'])) {
      expect(toggle.attributes('aria-checked')).toBe('true')
      expect(toggle.attributes('disabled')).toBeUndefined()
    }
    expect(wrapper.text()).not.toContain(HOLD_TEXT)
  })

  it('shows both switches off and locked in the Ebook settings, and says why', async () => {
    readerSettingsMock.effective.value = {
      ...look,
      overrideBookFormatting: true,
      footerDisplayMode: 0,
      ...EPUB_COMFORT_DEFAULTS,
      plainAlignment: true,
    } as EpubReaderSettings
    const wrapper = mount(EbookSettings, { props: { embedded: true } })
    await flushPromises()

    const rows = wrapper.findAll('.settings-row').filter((row) => /^(Justify|Hyphenation)/.test(row.text()))
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      const toggle = row.get('[role="switch"]')
      expect(toggle.attributes('aria-checked')).toBe('false')
      expect(toggle.attributes('disabled')).toBeDefined()
      expect(row.text()).toContain(HOLD_TEXT)
    }
  })
})
