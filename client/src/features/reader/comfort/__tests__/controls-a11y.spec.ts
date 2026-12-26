import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { EPUB_COMFORT_DEFAULTS, type CustomReaderTheme } from '@bookorbit/types'
import MediaOverlayMiniPlayer from '../../media-overlay/components/MediaOverlayMiniPlayer.vue'
import { useMediaOverlay } from '../../media-overlay/composables/useMediaOverlay'
import type { FoliateMediaOverlay } from '../../epub/composables/useFoliate'
import ComfortAidsSettings from '../components/ComfortAidsSettings.vue'
import CustomThemeEditor from '../components/CustomThemeEditor.vue'
import HighlightColorPicker from '../components/HighlightColorPicker.vue'
import { EN } from '../i18n/en'

const FOCUS_RING = /focus-(visible|within):(ring-2|outline-2)/

function hasFocusRing(el: { attributes: (name: string) => string | undefined }) {
  return FOCUS_RING.test(el.attributes('class') ?? '')
}

const calm: CustomReaderTheme = { id: 'calm-1', name: 'Calm', bg: '#f4efe4', fg: '#2b2620', link: '#1f5f8b', highlight: '#ffd54f' }

describe('highlight colour picker', () => {
  it('names each swatch in words, never as a colour code', () => {
    const wrapper = mount(HighlightColorPicker, { props: { modelValue: null } })
    const labels = wrapper.findAll('button[aria-pressed]').map((button) => button.attributes('aria-label') ?? button.text())
    expect(labels).toEqual(['Theme', 'Yellow', 'Sky blue', 'Mint', 'Pink', 'Peach', 'Lavender'])
  })

  it('shows keyboard focus on the custom colour and marks a custom colour as chosen', () => {
    const plain = mount(HighlightColorPicker, { props: { modelValue: '#ffd54f' } })
    const custom = plain.get('[data-testid="highlight-custom"]')
    expect(hasFocusRing(custom)).toBe(true)
    expect(custom.attributes('data-selected')).toBeUndefined()

    const chosen = mount(HighlightColorPicker, { props: { modelValue: '#123456' } })
    const picked = chosen.get('[data-testid="highlight-custom"]')
    expect(picked.attributes('data-selected')).toBe('true')
    expect(picked.attributes('style')).toContain('rgb(18, 52, 86)')
  })

  it('draws keyboard focus differently from the chosen ring', () => {
    const wrapper = mount(HighlightColorPicker, { props: { modelValue: '#123456' } })
    const custom = wrapper.get('[data-testid="highlight-custom"]').attributes('class') ?? ''
    expect(custom).toMatch(/focus-within:outline-2/)
    expect(custom).not.toMatch(/focus-within:ring-/)
    const chosenSwatch = mount(HighlightColorPicker, { props: { modelValue: '#ffd54f' } }).get('button[aria-label="Yellow"]')
    expect(chosenSwatch.attributes('class')).toMatch(/focus-visible:outline-2/)
    expect(chosenSwatch.attributes('class')).not.toMatch(/focus-visible:ring-/)
  })
})

describe('custom theme editor', () => {
  it('shows keyboard focus on every control and hides decorative icons', async () => {
    const wrapper = mount(CustomThemeEditor, { props: { customThemes: [calm], themeName: 'default' } })
    for (const button of wrapper.findAll('button')) expect(hasFocusRing(button)).toBe(true)
    for (const icon of wrapper.findAll('svg')) expect(icon.attributes('aria-hidden')).toBe('true')

    await wrapper
      .findAll('button')
      .find((button) => button.attributes('aria-label')?.includes('Calm'))!
      .trigger('click')
    for (const control of wrapper.findAll('form input, form button')) expect(hasFocusRing(control)).toBe(true)
  })
})

describe('comfort presets', () => {
  it('names each preset button by its title and reads its hint as a description', () => {
    const wrapper = mount(ComfortAidsSettings, {
      props: { comfort: EPUB_COMFORT_DEFAULTS, look: { fontFamily: null, letterSpacing: null, wordSpacing: null } },
      attachTo: document.body,
    })
    const textOf = (ids: string | undefined) =>
      (ids ?? '')
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
        .join(' ')
    const buttons = wrapper.findAll('button[data-preset]')
    expect(buttons.map((button) => textOf(button.attributes('aria-labelledby')))).toEqual([EN.presets.dyslexia, EN.presets.adhd])
    expect(buttons.map((button) => textOf(button.attributes('aria-describedby')))).toEqual([EN.presets.dyslexiaHint, EN.presets.adhdHint])
    wrapper.unmount()
  })
})

describe('narration mini player', () => {
  const overlay = useMediaOverlay()
  afterEach(() => overlay.stop())

  it('gives every button a type, a name and a focus ring, and moves only when motion is allowed', () => {
    const mo = Object.assign(new EventTarget(), {
      start: vi.fn<() => Promise<boolean>>(async () => true),
      pause: vi.fn<() => void>(),
      resume: vi.fn<() => void>(),
      stop: vi.fn<() => void>(),
      next: vi.fn<() => void>(),
      prev: vi.fn<() => void>(),
      setRate: vi.fn<(rate: number) => void>(),
      setVolume: vi.fn<(volume: number) => void>(),
      unlock: vi.fn<() => void>(),
      narratedChapter: vi.fn<() => null>(() => null),
      seekBy: vi.fn<(seconds: number) => Promise<void>>(async () => {}),
      narrates: vi.fn<() => Promise<boolean>>(async () => true),
      cue: vi.fn<() => Promise<boolean>>(async () => true),
    }) satisfies FoliateMediaOverlay
    overlay.start(mo, () => undefined, { bookId: 1, bookFileId: 2, title: 'Book', author: null, coverUrl: null } as never)
    const wrapper = mount(MediaOverlayMiniPlayer, { attachTo: document.body })
    const buttons = wrapper.findAll('button')
    expect(buttons.length).toBeGreaterThan(4)
    for (const button of buttons) {
      expect(button.attributes('type')).toBe('button')
      expect(button.attributes('aria-label')).toBeTruthy()
      expect(hasFocusRing(button)).toBe(true)
    }
    for (const icon of wrapper.findAll('button > svg')) expect(icon.attributes('aria-hidden')).toBe('true')
    expect(wrapper.get('.fixed').attributes('class')).toContain('motion-reduce:transition-none')
    wrapper.unmount()
  })
})
