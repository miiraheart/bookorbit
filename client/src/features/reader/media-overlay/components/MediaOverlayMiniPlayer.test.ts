import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import MediaOverlayMiniPlayer from './MediaOverlayMiniPlayer.vue'
import { useMediaOverlay } from '../composables/useMediaOverlay'
import type { FoliateMediaOverlay } from '../../epub/composables/useFoliate'
import type { TtsCurrentBook } from '@/features/tts/lib/tts-state'

function fakeOverlay() {
  return Object.assign(new EventTarget(), {
    start: vi.fn<() => Promise<boolean>>(async () => true),
    pause: vi.fn<() => void>(),
    resume: vi.fn<() => boolean>(() => true),
    stop: vi.fn<() => void>(),
    next: vi.fn<() => void>(),
    prev: vi.fn<() => void>(),
    setRate: vi.fn<(rate: number) => void>(),
    setVolume: vi.fn<(volume: number) => void>(),
    unlock: vi.fn<() => void>(),
    narratedChapter: vi.fn<() => null>(() => null),
  }) satisfies FoliateMediaOverlay
}

const book: TtsCurrentBook = { bookId: 1, bookFileId: 2, title: 'Book', author: null, coverUrl: null, totalChapters: 3 }

describe('MediaOverlayMiniPlayer', () => {
  const player = useMediaOverlay()

  afterEach(() => {
    player.stop()
    player.setRate(1)
  })

  it('shows time left in the chapter and the book, following the speed', async () => {
    const mo = fakeOverlay()
    player.start(mo, () => undefined, book, { durationSeconds: null })
    const wrapper = mount(MediaOverlayMiniPlayer)

    mo.dispatchEvent(new CustomEvent('progress', { detail: { sectionIndex: 1, position: 60, duration: 307, before: 300, after: 3600, total: null } }))
    await nextTick()
    expect(wrapper.get('[data-testid="narration-time-left"]').text()).toBe('4:07 left in chapter1:04:07 left in book')
    expect(wrapper.get('[data-testid="narration-chapter-progress"]').attributes('aria-valuenow')).toBe('19.5')

    player.setRate(2)
    await nextTick()
    expect(wrapper.get('[data-testid="narration-time-left"]').text()).toContain('2:04 left in chapter')
    wrapper.unmount()
  })

  it('shows no figure for the book when its length is unknown', async () => {
    const mo = fakeOverlay()
    player.start(mo, () => undefined, book)
    const wrapper = mount(MediaOverlayMiniPlayer)

    mo.dispatchEvent(new CustomEvent('progress', { detail: { sectionIndex: 0, position: 0, duration: 60, before: null, after: null, total: null } }))
    await nextTick()

    expect(wrapper.get('[data-testid="narration-time-left"]').text()).toBe('1:00 left in chapter')
    wrapper.unmount()
  })

  it('offers Continue when the browser refused to play, and plays on that tap', async () => {
    const mo = fakeOverlay()
    player.start(mo, () => undefined, book)
    const wrapper = mount(MediaOverlayMiniPlayer)

    mo.dispatchEvent(new CustomEvent('statechange', { detail: { state: 'blocked' } }))
    mo.dispatchEvent(new CustomEvent('error', { detail: { code: 'blocked', cause: new Error('not allowed by the user agent') } }))
    await nextTick()
    expect(wrapper.get('[role="alert"]').text()).toContain('Your browser paused the narration')
    expect(wrapper.get('[role="alert"]').text()).not.toContain('user agent')

    await wrapper.get('[data-testid="narration-continue"]').trigger('click')

    expect(mo.resume).toHaveBeenCalledOnce()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('says when the narration reached the end of the book', async () => {
    const mo = fakeOverlay()
    player.start(mo, () => undefined, book)
    const wrapper = mount(MediaOverlayMiniPlayer)

    mo.dispatchEvent(new CustomEvent('statechange', { detail: { state: 'ended' } }))
    await nextTick()

    expect(wrapper.get('[role="status"]').text()).toBe('You reached the end of the narration.')
    expect(wrapper.get('[aria-label="Play narration"]').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })
})
