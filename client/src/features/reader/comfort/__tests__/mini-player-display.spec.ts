import { afterEach, describe, expect, it, vi } from 'vitest'
import { computed, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { EPUB_COMFORT_DEFAULTS, EPUB_READER_DEFAULTS, type EpubComfortSettings } from '@bookorbit/types'
import MediaOverlayMiniPlayer from '../../media-overlay/components/MediaOverlayMiniPlayer.vue'
import { useMediaOverlay } from '../../media-overlay/composables/useMediaOverlay'
import type { FoliateMediaOverlay } from '../../epub/composables/useFoliate'
import { useMiniPlayerSpace } from '../../media-overlay/composables/useMiniPlayerSpace'
import { useTtsMiniPlayerUi } from '@/features/tts/composables/useTtsMiniPlayerUi'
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
    place: vi.fn<() => null>(() => null),
  })
}

describe('read-along mini player display settings', () => {
  const overlay = useMediaOverlay()
  let unregister: (() => void) | null = null

  afterEach(() => {
    overlay.stop()
    unregister?.()
  })

  it('tells the reader how much room the closed player takes, keeps it while a panel is open, and frees it when narration stops', async () => {
    // Layout offsets as a browser gives them: the card grows with an open panel, the bar moves down by as much.
    let cardHeight = 104
    let barTop = 1
    const offsets = [
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
        return this.classList.contains('bg-card') ? cardHeight : 0
      }),
      vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
        return this.hasAttribute('data-mini-player-bar') ? barTop : 0
      }),
      vi.spyOn(Element.prototype, 'clientTop', 'get').mockImplementation(function (this: Element) {
        return this.classList.contains('bg-card') ? 1 : 0
      }),
    ]
    try {
      unregister = useReaderDisplayBridge().register({
        state: computed(() => ({ ...EPUB_READER_DEFAULTS }) as unknown as ReaderState),
        comfort: computed(() => ({ ...EPUB_COMFORT_DEFAULTS })),
        isFixedLayout: ref(false),
        updateLook: vi.fn<() => void>(),
        updateComfort: vi.fn<() => void>(),
        applyPreset: vi.fn<() => void>(),
        flowForced: computed(() => false),
      })
      overlay.start(fakeOverlay(), () => undefined, { bookId: 1, bookFileId: 2, title: 'Book', author: null, coverUrl: null } as never)
      const wrapper = mount(MediaOverlayMiniPlayer, { attachTo: document.body })
      const root = wrapper.get<HTMLElement>('[data-mini-player]').element
      root.style.bottom = '16px'
      await nextTick()
      await nextTick()
      const { space } = useMiniPlayerSpace()
      expect(space.value).toBe(120)

      cardHeight = 500
      barTop = 397
      await wrapper.get('[data-testid="mini-player-display"]').trigger('click')
      window.dispatchEvent(new Event('resize'))
      expect(space.value).toBe(120)

      useTtsMiniPlayerUi().setReaderFooterVisible(true)
      root.style.bottom = '56px'
      await nextTick()
      window.dispatchEvent(new Event('resize'))
      expect(space.value).toBe(120)
      useTtsMiniPlayerUi().setReaderFooterVisible(false)
      // The player is still sliding back down when it is measured.
      root.style.bottom = '40px'
      window.dispatchEvent(new Event('resize'))
      expect(space.value).toBe(120)
      root.style.bottom = '16px'

      overlay.stop()
      await nextTick()
      await nextTick()
      expect(space.value).toBe(0)
      wrapper.unmount()
    } finally {
      for (const spy of offsets) spy.mockRestore()
      useMiniPlayerSpace().setSpace(0)
    }
  })

  it('keeps the room it took when a line of the closed player goes away, until the window changes size', async () => {
    let cardHeight = 104
    const resized: (() => void)[] = []
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized.push(callback)
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => cardHeight)
    const { space } = useMiniPlayerSpace()
    try {
      overlay.start(fakeOverlay(), () => undefined, { bookId: 1, bookFileId: 2, title: 'Book', author: null, coverUrl: null } as never)
      const wrapper = mount(MediaOverlayMiniPlayer, { attachTo: document.body })
      await nextTick()
      await nextTick()
      expect(space.value).toBe(120)
      cardHeight = 134
      for (const callback of resized) callback()
      expect(space.value).toBe(150)
      cardHeight = 104
      for (const callback of resized) callback()
      expect(space.value).toBe(150)
      window.dispatchEvent(new Event('resize'))
      expect(space.value).toBe(120)
      wrapper.unmount()
    } finally {
      height.mockRestore()
      vi.unstubAllGlobals()
      useMiniPlayerSpace().setSpace(0)
    }
  })

  it('holds the place of both position rows from the start of narration until the first time arrives', async () => {
    const mo = fakeOverlay()
    overlay.start(mo, () => undefined, { bookId: 1, bookFileId: 2, title: 'Book', author: null, coverUrl: null } as never)
    const wrapper = mount(MediaOverlayMiniPlayer, { attachTo: document.body })
    await nextTick()
    expect(wrapper.findAll('[data-testid="narration-position-pending"]')).toHaveLength(2)
    expect(wrapper.find('[role="progressbar"]').exists()).toBe(false)

    mo.dispatchEvent(new CustomEvent('progress', { detail: { sectionIndex: 1, position: 5, duration: 60, before: 0, after: 60, total: 120 } }))
    await nextTick()
    expect(wrapper.find('[data-testid="narration-position-pending"]').exists()).toBe(false)
    expect(wrapper.findAll('[role="progressbar"]')).toHaveLength(2)

    mo.dispatchEvent(new CustomEvent('progress', { detail: null }))
    await nextTick()
    expect(wrapper.find('[data-testid="narration-position-pending"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('says why the page layout does not change while read-along forces the scrolled view', async () => {
    const forced = ref(true)
    unregister = useReaderDisplayBridge().register({
      state: computed(() => ({ ...EPUB_READER_DEFAULTS }) as unknown as ReaderState),
      comfort: computed(() => ({ ...EPUB_COMFORT_DEFAULTS })),
      isFixedLayout: ref(false),
      updateLook: vi.fn<() => void>(),
      updateComfort: vi.fn<() => void>(),
      applyPreset: vi.fn<() => void>(),
      flowForced: computed(() => forced.value),
    })
    overlay.start(fakeOverlay(), () => undefined, { bookId: 1, bookFileId: 2, title: 'Book', author: null, coverUrl: null } as never)
    const wrapper = mount(MediaOverlayMiniPlayer, { attachTo: document.body })
    await wrapper.get('[data-testid="mini-player-display"]').trigger('click')
    const panel = wrapper.get('[data-testid="read-along-display-panel"]')
    const note = panel.get('[data-layout-forced]')
    expect(note.text()).toContain('Use scrolled view while reading along')
    const layoutGroups = panel.findAll('[role="group"]').filter((group) => group.attributes('aria-describedby') === note.attributes('id'))
    expect(layoutGroups).toHaveLength(2)
    forced.value = false
    await nextTick()
    expect(panel.find('[data-layout-forced]').exists()).toBe(false)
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
      applyPreset: vi.fn<() => void>(),
      flowForced: computed(() => false),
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
      applyPreset: vi.fn<() => void>(),
      flowForced: computed(() => false),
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
