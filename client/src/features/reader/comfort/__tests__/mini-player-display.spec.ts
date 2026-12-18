import { afterEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { EPUB_COMFORT_DEFAULTS, EPUB_READER_DEFAULTS, type EpubComfortSettings } from '@bookorbit/types'
import MediaOverlayMiniPlayer from '../../media-overlay/components/MediaOverlayMiniPlayer.vue'
import { useMediaOverlay } from '../../media-overlay/composables/useMediaOverlay'
import type { FoliateMediaOverlay } from '../../epub/composables/useFoliate'
import { useReaderDisplayBridge } from '../composables/useReaderDisplayBridge'
import type { ReaderState } from '../../epub/composables/useReaderState'

function fakeOverlay(): FoliateMediaOverlay {
  return Object.assign(new EventTarget(), {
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
  })
}

describe('read-along mini player display settings', () => {
  const overlay = useMediaOverlay()
  let unregister: (() => void) | null = null

  afterEach(() => {
    overlay.stop()
    unregister?.()
  })

  it('shows the presets turned on and the settings this book keeps, and toggles a preset from the mini player', async () => {
    const togglePreset = vi.fn<() => Promise<void>>(async () => {})
    unregister = useReaderDisplayBridge().register({
      state: computed(() => ({ ...EPUB_READER_DEFAULTS }) as unknown as ReaderState),
      comfort: computed(() => ({ ...EPUB_COMFORT_DEFAULTS })),
      isFixedLayout: ref(false),
      updateLook: vi.fn<() => void>(),
      updateComfort: vi.fn<() => void>(),
      activePresets: computed(() => ['adhd' as const]),
      presetPinnedKeys: computed(() => ['fontSize']),
      togglePreset,
      turnOffAids: vi.fn<() => Promise<() => void>>(async () => () => {}),
      lineLimitedByPage: computed(() => false),
      oldPresetImprint: computed(() => null),
      dropOldPreset: vi.fn<() => void>(),
    })
    overlay.start(fakeOverlay(), () => undefined, { bookId: 1, bookFileId: 2, title: 'Book', author: null, coverUrl: null } as never)
    const wrapper = mount(MediaOverlayMiniPlayer, { attachTo: document.body })
    await wrapper.get('[data-testid="mini-player-display"]').trigger('click')
    const panel = wrapper.get('[data-testid="read-along-display-panel"]')
    expect(panel.get('[data-preset="adhd"]').attributes('aria-pressed')).toBe('true')
    expect(panel.get('[data-preset-pinned]').text()).toContain('text size')
    await panel.get('[data-preset="dyslexia"]').trigger('click')
    expect(togglePreset).toHaveBeenCalledWith('dyslexia')
    wrapper.unmount()
  })

  it('opens page layout, theme and read-along settings from the mini player, and saves what changes', async () => {
    const comfort = ref<EpubComfortSettings>({ ...EPUB_COMFORT_DEFAULTS })
    const updateComfort = vi.fn<(patch: Partial<EpubComfortSettings>) => void>((patch) => (comfort.value = { ...comfort.value, ...patch }))
    const updateLook = vi.fn<(patch: Partial<ReaderState>) => void>()
    unregister = useReaderDisplayBridge().register({
      state: computed(() => ({ ...EPUB_READER_DEFAULTS }) as unknown as ReaderState),
      comfort: computed(() => comfort.value),
      isFixedLayout: ref(false),
      updateLook,
      updateComfort,
      activePresets: computed(() => []),
      presetPinnedKeys: computed(() => []),
      togglePreset: vi.fn<() => Promise<void>>(async () => {}),
      turnOffAids: vi.fn<() => Promise<() => void>>(async () => () => {}),
      lineLimitedByPage: computed(() => false),
      oldPresetImprint: computed(() => null),
      dropOldPreset: vi.fn<() => void>(),
    })
    overlay.start(fakeOverlay(), () => undefined, { bookId: 1, bookFileId: 2, title: 'Book', author: null, coverUrl: null } as never)
    const wrapper = mount(MediaOverlayMiniPlayer, { attachTo: document.body })

    await wrapper.get('[data-testid="mini-player-lyrics"]').trigger('click')
    expect(updateComfort).toHaveBeenLastCalledWith({ readAlongLyrics: true })

    await wrapper.get('[data-testid="mini-player-display"]').trigger('click')
    const panel = wrapper.get('[data-testid="read-along-display-panel"]')
    expect(panel.text()).toContain('Two pages')
    expect(panel.text()).toContain('Use scrolled view while reading along')

    const twoPages = panel.findAll('button').find((button) => button.text() === 'Two pages')!
    await twoPages.trigger('click')
    expect(updateLook).toHaveBeenLastCalledWith({ maxColumnCount: 2 })

    const unit = panel.get('[data-testid="read-along-highlight-unit"]')
    expect(unit.get('[aria-pressed="true"]').text()).toBe('Sentence and word')
    await unit
      .findAll('button')
      .find((button) => button.text() === 'Sentence')!
      .trigger('click')
    expect(updateComfort).toHaveBeenLastCalledWith({ readAlongHighlightUnit: 'sentence' })

    await panel.get('[data-theme-name="warm-night"]').trigger('click')
    expect(updateLook).toHaveBeenLastCalledWith({ themeName: 'warm-night', isDark: true })
    wrapper.unmount()
  })

  it('makes a sleep timer picked during playback the one read-along starts with', async () => {
    const updateComfort = vi.fn<(patch: Partial<EpubComfortSettings>) => void>()
    unregister = useReaderDisplayBridge().register({
      state: computed(() => ({ ...EPUB_READER_DEFAULTS }) as unknown as ReaderState),
      comfort: computed(() => ({ ...EPUB_COMFORT_DEFAULTS })),
      isFixedLayout: ref(false),
      updateLook: vi.fn<() => void>(),
      updateComfort,
      activePresets: computed(() => []),
      presetPinnedKeys: computed(() => []),
      togglePreset: vi.fn<() => Promise<void>>(async () => {}),
      turnOffAids: vi.fn<() => Promise<() => void>>(async () => () => {}),
      lineLimitedByPage: computed(() => false),
      oldPresetImprint: computed(() => null),
      dropOldPreset: vi.fn<() => void>(),
    })
    overlay.start(fakeOverlay(), () => undefined, { bookId: 1, bookFileId: 2, title: 'Book', author: null, coverUrl: null } as never)
    const wrapper = mount(MediaOverlayMiniPlayer, { attachTo: document.body })
    await wrapper.get('[aria-label="Show controls"]').trigger('click')
    const preset = wrapper.findAll('button').find((button) => button.attributes('aria-pressed') === 'false' && /15/.test(button.text()))!
    await preset.trigger('click')
    expect(updateComfort).toHaveBeenLastCalledWith({ readAlongSleepMinutes: 15 })
    expect(overlay.sleepTimer.activeMinutes.value).toBe(15)
    wrapper.unmount()
  })
})
