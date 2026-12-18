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
    seekBy: vi.fn<(seconds: number) => Promise<void>>(async () => {}),
    narrates: vi.fn<() => Promise<boolean>>(async () => true),
    cue: vi.fn<() => Promise<boolean>>(async () => true),
  }) satisfies FoliateMediaOverlay
}

const book: TtsCurrentBook = { bookId: 1, bookFileId: 2, title: 'Book', author: null, coverUrl: null, totalChapters: 3 }

describe('MediaOverlayMiniPlayer', () => {
  const player = useMediaOverlay()

  afterEach(() => {
    player.stop()
    player.setRate(1)
  })

  function row(wrapper: ReturnType<typeof mount>, scope: 'chapter' | 'book') {
    const position = wrapper.get(`[data-testid="narration-${scope}-position"]`)
    return {
      elapsed: position.get('[data-testid="narration-elapsed"]').text(),
      phoneLeft: position.get('[data-testid="narration-left-short"]'),
      desktopLeft: position.get('[data-testid="narration-left-long"]'),
    }
  }

  it('shows a total that elapsed and left add up to, however the speed divides them', async () => {
    const mo = fakeOverlay()
    player.start(mo, () => undefined, book, { durationSeconds: null })
    player.setRate(1.2)
    const wrapper = mount(MediaOverlayMiniPlayer)

    mo.dispatchEvent(
      new CustomEvent('progress', { detail: { sectionIndex: 0, position: 0.07, duration: 600, before: null, after: null, total: null } }),
    )
    await nextTick()

    expect(row(wrapper, 'chapter').elapsed).toBe('Chapter 0:00 / 8:20 · 0%')
    expect(row(wrapper, 'chapter').phoneLeft.text()).toBe('8:20 left')
  })

  it('never cuts the position on a phone: the row wraps and each figure stays whole', async () => {
    const mo = fakeOverlay()
    player.start(mo, () => undefined, book, { durationSeconds: null })
    const wrapper = mount(MediaOverlayMiniPlayer)

    mo.dispatchEvent(new CustomEvent('progress', { detail: { sectionIndex: 9, position: 60, duration: 4313, before: 41600, after: 0, total: null } }))
    await nextTick()

    for (const scope of ['chapter', 'book'] as const) {
      const block = wrapper.get(`[data-testid="narration-${scope}-position"]`)
      const elapsed = block.get('[data-testid="narration-elapsed"]')
      const line = elapsed.element.parentElement!
      expect(line.className).toContain('flex-wrap')
      for (const part of [elapsed, block.get('[data-testid="narration-left-short"]'), block.get('[data-testid="narration-left-long"]')]) {
        expect(part.classes()).toContain('whitespace-nowrap')
        expect(part.classes()).not.toContain('truncate')
      }
      expect(block.findAll('.truncate, .overflow-hidden, .text-ellipsis').filter((el) => el.attributes('role') !== 'progressbar')).toEqual([])
    }
  })

  it('shows how far into the chapter and the book, and what is left of each, following the speed', async () => {
    const mo = fakeOverlay()
    player.start(mo, () => undefined, book, { durationSeconds: null })
    const wrapper = mount(MediaOverlayMiniPlayer)

    mo.dispatchEvent(new CustomEvent('progress', { detail: { sectionIndex: 1, position: 60, duration: 307, before: 300, after: 3600, total: null } }))
    await nextTick()

    const chapter = row(wrapper, 'chapter')
    expect(chapter.elapsed).toBe('Chapter 1:00 / 5:07 · 19%')
    expect(chapter.phoneLeft.text()).toBe('4:07 left')
    expect(chapter.phoneLeft.classes()).toContain('sm:hidden')
    expect(chapter.desktopLeft.text()).toBe('4:07 left in chapter')
    expect(chapter.desktopLeft.classes()).toContain('max-sm:hidden')

    const bookRow = row(wrapper, 'book')
    expect(bookRow.elapsed).toBe('Book 6:00 / 1:10:07 · 8%')
    expect(bookRow.phoneLeft.text()).toBe('1:04:07 left')
    expect(bookRow.desktopLeft.text()).toBe('1:04:07 left in book')

    const chapterBar = wrapper.get('[data-testid="narration-chapter-progress"]')
    expect(chapterBar.attributes()).toMatchObject({
      role: 'progressbar',
      'aria-label': 'Chapter progress',
      'aria-valuemin': '0',
      'aria-valuemax': '100',
      'aria-valuenow': '19.5',
      'aria-valuetext': '19%: 1 minute of 5 minutes and 7 seconds, 4 minutes and 7 seconds left',
    })
    const bookBar = wrapper.get('[data-testid="narration-book-progress"]')
    expect(bookBar.attributes()).toMatchObject({
      role: 'progressbar',
      'aria-label': 'Book progress',
      'aria-valuemin': '0',
      'aria-valuemax': '100',
      'aria-valuenow': '8.6',
      'aria-valuetext': '8%: 6 minutes of 1 hour, 10 minutes, and 7 seconds, 1 hour, 4 minutes, and 7 seconds left',
    })

    player.setRate(2)
    await nextTick()
    expect(row(wrapper, 'chapter').elapsed).toBe('Chapter 0:30 / 2:34 · 19%')
    expect(row(wrapper, 'chapter').phoneLeft.text()).toBe('2:04 left')
    expect(wrapper.get('[data-testid="narration-chapter-progress"]').attributes('aria-valuenow')).toBe('19.5')
    wrapper.unmount()
  })

  it('shows the same position while the controls are open', async () => {
    const mo = fakeOverlay()
    player.start(mo, () => undefined, book, { durationSeconds: null })
    const wrapper = mount(MediaOverlayMiniPlayer)

    mo.dispatchEvent(new CustomEvent('progress', { detail: { sectionIndex: 1, position: 60, duration: 307, before: 300, after: 3600, total: null } }))
    await nextTick()
    await wrapper.get('[aria-label="Show controls"]').trigger('click')

    expect(wrapper.find('[aria-label="Hide controls"]').exists()).toBe(true)
    expect(row(wrapper, 'chapter').elapsed).toBe('Chapter 1:00 / 5:07 · 19%')
    expect(row(wrapper, 'book').elapsed).toBe('Book 6:00 / 1:10:07 · 8%')
    expect(wrapper.find('[data-testid="narration-book-progress"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('shows no figure for the book when its length is unknown', async () => {
    const mo = fakeOverlay()
    player.start(mo, () => undefined, book)
    const wrapper = mount(MediaOverlayMiniPlayer)

    mo.dispatchEvent(new CustomEvent('progress', { detail: { sectionIndex: 0, position: 0, duration: 60, before: null, after: null, total: null } }))
    await nextTick()

    expect(row(wrapper, 'chapter').elapsed).toBe('Chapter 0:00 / 1:00 · 0%')
    expect(row(wrapper, 'chapter').desktopLeft.text()).toBe('1:00 left in chapter')
    expect(wrapper.find('[data-testid="narration-book-position"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="narration-book-progress"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows the book time left without a book bar when how far in the book is unknown', async () => {
    const mo = fakeOverlay()
    player.start(mo, () => undefined, book)
    const wrapper = mount(MediaOverlayMiniPlayer)

    mo.dispatchEvent(
      new CustomEvent('progress', { detail: { sectionIndex: 1, position: 60, duration: 307, before: null, after: 3600, total: null } }),
    )
    await nextTick()

    const position = wrapper.get('[data-testid="narration-book-position"]')
    expect(position.find('[data-testid="narration-elapsed"]').exists()).toBe(false)
    expect(position.get('[data-testid="narration-left-long"]').text()).toBe('1:04:07 left in book')
    expect(wrapper.find('[data-testid="narration-book-progress"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="narration-chapter-progress"]').exists()).toBe(true)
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

  it('skips 10 seconds back and forward from two named buttons beside play', async () => {
    const mo = fakeOverlay()
    player.start(mo, () => undefined, book)
    const wrapper = mount(MediaOverlayMiniPlayer)

    const transport = wrapper.get('[role="group"][aria-label="Playback"]')
    const names = transport.findAll('button').map((button) => button.attributes('aria-label'))
    expect(names).toEqual(['Back 10 seconds', 'Previous sentence', 'Pause narration', 'Next sentence', 'Forward 10 seconds'])
    expect(transport.get('[data-testid="narration-skip-back"]').text()).toBe('10')

    await transport.get('[data-testid="narration-skip-back"]').trigger('click')
    await transport.get('[data-testid="narration-skip-forward"]').trigger('click')

    expect(mo.seekBy.mock.calls).toEqual([[-10], [10]])
    wrapper.unmount()
  })

  it('keeps back 10 seconds and turns forward off once narration reached the end', async () => {
    const mo = fakeOverlay()
    player.start(mo, () => undefined, book)
    const wrapper = mount(MediaOverlayMiniPlayer)

    mo.dispatchEvent(new CustomEvent('statechange', { detail: { state: 'ended' } }))
    await nextTick()

    expect(wrapper.get('[data-testid="narration-skip-forward"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="narration-skip-back"]').attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it('is wider from tablet width up, so the title still reads beside the five playback buttons', () => {
    const mo = fakeOverlay()
    player.start(mo, () => undefined, book)
    const wrapper = mount(MediaOverlayMiniPlayer)

    const outer = wrapper.get('[role="group"][aria-label="Playback"]').element.closest('.fixed')!
    expect(outer.className).toContain('w-[min(480px,calc(100vw-16px))]')
    expect(outer.className).toContain('sm:w-[min(560px,calc(100vw-16px))]')
    wrapper.unmount()
  })

  it('puts the playback buttons on their own centred row on a phone', () => {
    const mo = fakeOverlay()
    player.start(mo, () => undefined, book)
    const wrapper = mount(MediaOverlayMiniPlayer)

    const group = wrapper.get('[role="group"][aria-label="Playback"]')
    expect(group.classes()).toEqual(expect.arrayContaining(['max-sm:order-last', 'max-sm:basis-full', 'max-sm:justify-center']))
    expect(group.element.parentElement!.className).toContain('flex-wrap')
    wrapper.unmount()
  })
})
