import { describe, expect, it, vi } from 'vitest'
import { EPUB_COMFORT_DEFAULTS } from '@bookorbit/types'
import { useReadAlongFollow, type FollowRenderer, type FollowView } from '../composables/useReadAlongFollow'
import { comfortCss, firstBlockIn, LINE_FOCUS_CURRENT_CLASS } from '../lib/comfort-css'

function sentenceAt(top: number, height = 40): Element {
  const el = document.createElement('span')
  document.body.append(el)
  el.getBoundingClientRect = () => ({ top, height, bottom: top + height, left: 0, right: 100, width: 100, x: 0, y: top, toJSON: () => ({}) })
  return el
}

function setup(active = true) {
  const scrollToOffset = vi.fn<(offset: number, smooth?: boolean) => boolean>(() => true)
  const renderer: FollowRenderer = { scrolled: true, size: 800, viewSize: 20_000, getContents: () => [{ index: 3, doc: document }], scrollToOffset }
  const view = Object.assign(new EventTarget(), { renderer }) as EventTarget & FollowView
  const reopenCurrent = vi.fn<() => Promise<Element | null>>(async () => sentenceAt(6000))
  const follow = useReadAlongFollow({ active: () => active, position: () => 'middle', reopenCurrent, reducedMotion: () => false })
  follow.install(view)
  return { follow, view, scrollToOffset, reopenCurrent }
}

describe('read-along following', () => {
  it('keeps the narrated sentence in the middle without the page jumping to it', () => {
    const { view, scrollToOffset } = setup()
    const follower = view.mediaOverlayFollower!
    expect(follower.keepsPlace(3)).toBe(true)
    expect(follower.keepsPlace(4)).toBe(false)
    follower.follow(sentenceAt(5000), false)
    expect(scrollToOffset).toHaveBeenLastCalledWith(5000 + 20 - 360, true)
  })

  it('leaves a vertical chapter, which its scrolled view cannot hold in place, to the page to keep in view', () => {
    const scrollToOffset = vi.fn<(offset: number, smooth?: boolean) => boolean>(() => false)
    const renderer: FollowRenderer = {
      scrolled: true,
      scrollProp: 'scrollLeft',
      size: 800,
      viewSize: 20_000,
      getContents: () => [{ index: 3, doc: document }],
      scrollToOffset,
    }
    const view = Object.assign(new EventTarget(), { renderer }) as EventTarget & FollowView
    const follow = useReadAlongFollow({ active: () => true, position: () => 'middle', reopenCurrent: async () => null, reducedMotion: () => false })
    follow.install(view)

    expect(view.mediaOverlayFollower!.keepsPlace(3)).toBe(false)
    view.mediaOverlayFollower!.follow(sentenceAt(5000), false)
    expect(scrollToOffset).not.toHaveBeenCalled()
  })

  it('jumps without animation after a chapter change, and when motion is reduced', () => {
    const { view, scrollToOffset } = setup()
    view.mediaOverlayFollower!.follow(sentenceAt(100), true)
    expect(scrollToOffset).toHaveBeenLastCalledWith(0, false)
  })

  it('pauses when the reader scrolls by hand, holds still, and resumes from the back button', async () => {
    const { follow, view, scrollToOffset } = setup()
    const doc = document.implementation.createHTMLDocument('chapter')
    follow.listen(doc)
    doc.dispatchEvent(new Event('wheel'))
    expect(follow.paused.value).toBe(true)

    const follower = view.mediaOverlayFollower!
    expect(follower.keepsPlace(9)).toBe(true)
    const next = sentenceAt(7000)
    follower.follow(next, false)
    expect(scrollToOffset).not.toHaveBeenCalled()

    await follow.resume()
    expect(follow.paused.value).toBe(false)
    expect(scrollToOffset).toHaveBeenLastCalledWith(7000 + 20 - 360, false)

    scrollToOffset.mockClear()
    follow.recentre()
    expect(scrollToOffset).toHaveBeenCalledWith(7000 + 20 - 360, false)
  })

  it('reopens the narrated chapter when the reader scrolled out of it', async () => {
    const { follow, view, scrollToOffset, reopenCurrent } = setup()
    view.dispatchEvent(new Event('touchmove'))
    expect(follow.paused.value).toBe(true)
    await follow.resume()
    expect(reopenCurrent).toHaveBeenCalled()
    expect(scrollToOffset).toHaveBeenLastCalledWith(6000 + 20 - 360, false)
  })

  it('never takes the reader back to a sentence of a chapter the narration has left', async () => {
    const { follow, view, reopenCurrent } = setup()
    const follower = view.mediaOverlayFollower!
    follower.follow(sentenceAt(5000), false)
    view.dispatchEvent(new Event('wheel'))
    follower.follow(null, false)
    await follow.resume()
    expect(reopenCurrent).toHaveBeenCalled()
  })

  it('holds still for the next word on the same line, and moves for a new line or sentence', () => {
    const { view, scrollToOffset } = setup()
    const follower = view.mediaOverlayFollower!
    document.body.innerHTML = '<span id="s1" class="bo-read-along-sentence"></span><span id="s2" class="bo-read-along-sentence"></span>'
    const word = (sentence: string, top: number) => {
      const el = document.createElement('span')
      document.getElementById(sentence)!.append(el)
      el.getBoundingClientRect = () => ({ top, height: 20, bottom: top + 20, left: 0, right: 50, width: 50, x: 0, y: top, toJSON: () => ({}) })
      return el
    }
    follower.follow(word('s1', 5000), false)
    expect(scrollToOffset).toHaveBeenCalledTimes(1)
    follower.follow(word('s1', 5001), false)
    expect(scrollToOffset).toHaveBeenCalledTimes(1)
    follower.follow(word('s1', 5030), false)
    expect(scrollToOffset).toHaveBeenCalledTimes(2)
    follower.follow(word('s2', 5030), false)
    expect(scrollToOffset).toHaveBeenCalledTimes(3)
  })

  it('counts the top padding of the scrolled view, so the line sits where it was asked to', () => {
    const { view, scrollToOffset } = setup()
    const frame = document.createElement('iframe')
    document.body.append(frame)
    const renderer = view.renderer!
    Object.assign(renderer, { start: 1000, getBoundingClientRect: () => ({ top: 60 }) as DOMRect })
    frame.getBoundingClientRect = () => ({ top: 60 + 48 - 1000 }) as DOMRect
    const el = frame.contentDocument!.createElement('span')
    frame.contentDocument!.body.append(el)
    el.getBoundingClientRect = () => ({ top: 5000, height: 40, bottom: 5040, left: 0, right: 100, width: 100, x: 0, y: 5000, toJSON: () => ({}) })
    view.mediaOverlayFollower!.follow(el, false)
    expect(scrollToOffset).toHaveBeenLastCalledWith(48 + 5000 + 20 - 360, true)
  })

  it('pauses when a scroll settles away from where it put the view (scrollbar, keys), not for its own or foliate moves', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000)
    const { follow, view, scrollToOffset } = setup()
    const renderer = view.renderer!
    view.mediaOverlayFollower!.follow(sentenceAt(5000), true)
    const target = scrollToOffset.mock.lastCall![0]

    renderer.start = target
    now.mockReturnValue(2000)
    follow.onRelocate('scroll')
    expect(follow.paused.value).toBe(false)

    renderer.start = 0
    follow.onRelocate('anchor')
    follow.onRelocate('navigation')
    expect(follow.paused.value).toBe(false)

    follow.onRelocate('scroll')
    expect(follow.paused.value).toBe(true)
    now.mockRestore()
  })

  it('lets a smooth centring run without taking it for the reader', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000)
    const { follow, view } = setup()
    view.mediaOverlayFollower!.follow(sentenceAt(5000), false)
    view.renderer!.start = 10
    now.mockReturnValue(1500)
    follow.onRelocate('scroll')
    expect(follow.paused.value).toBe(false)
    now.mockRestore()
  })

  it('pauses for a scrollbar drag that ends while a smooth centring could still run', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000)
    const { follow, view, scrollToOffset } = setup()
    view.renderer!.start = 0
    view.mediaOverlayFollower!.follow(sentenceAt(5000), false)
    const target = scrollToOffset.mock.lastCall![0]
    view.renderer!.start = target + 900
    now.mockReturnValue(1400)
    follow.onRelocate('scroll')
    expect(follow.paused.value).toBe(true)
    now.mockRestore()
  })

  it('pauses for a scrollbar drag that ends on the way of a smooth centring, once the reader took hold of the scroll area', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000)
    const { follow, view, scrollToOffset } = setup()
    view.renderer!.start = 0
    view.mediaOverlayFollower!.follow(sentenceAt(5000), false)
    const target = scrollToOffset.mock.lastCall![0]
    view.dispatchEvent(new MouseEvent('pointerdown', { button: 0 }))
    view.renderer!.start = Math.round(target / 2)
    now.mockReturnValue(1400)
    follow.onRelocate('scroll')
    expect(follow.paused.value).toBe(true)
    window.dispatchEvent(new MouseEvent('pointerup', { button: 0 }))
    now.mockRestore()
  })

  it('keeps a smooth centring its own when a tap in the margin lets it reach its target', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000)
    const { follow, view, scrollToOffset } = setup()
    view.renderer!.start = 0
    view.mediaOverlayFollower!.follow(sentenceAt(5000), false)
    const target = scrollToOffset.mock.lastCall![0]
    view.dispatchEvent(new MouseEvent('pointerdown', { button: 0 }))
    window.dispatchEvent(new MouseEvent('pointerup', { button: 0 }))
    view.renderer!.start = target
    now.mockReturnValue(2000)
    follow.onRelocate('scroll')
    expect(follow.paused.value).toBe(false)
    now.mockRestore()
  })

  it('keeps a smooth centring its own when the press was inside the chapter, not on the view', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000)
    const { follow, view, scrollToOffset } = setup()
    view.renderer!.start = 0
    view.mediaOverlayFollower!.follow(sentenceAt(5000), false)
    const target = scrollToOffset.mock.lastCall![0]
    const doc = document.implementation.createHTMLDocument('chapter')
    follow.listen(doc)
    doc.dispatchEvent(new MouseEvent('pointerdown', { button: 0 }))
    view.renderer!.start = Math.round(target / 2)
    now.mockReturnValue(1400)
    follow.onRelocate('scroll')
    expect(follow.paused.value).toBe(false)
    now.mockRestore()
  })

  it('ignores a press with another button than the main one', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000)
    const { follow, view, scrollToOffset } = setup()
    view.renderer!.start = 0
    view.mediaOverlayFollower!.follow(sentenceAt(5000), false)
    const target = scrollToOffset.mock.lastCall![0]
    view.dispatchEvent(new MouseEvent('pointerdown', { button: 2 }))
    view.renderer!.start = Math.round(target / 2)
    now.mockReturnValue(1400)
    follow.onRelocate('scroll')
    expect(follow.paused.value).toBe(false)
    now.mockRestore()
  })

  it('moves nothing under a held scroll area, and centres the sentence narrated meanwhile once let go', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    try {
      const { view, scrollToOffset } = setup()
      view.dispatchEvent(new MouseEvent('pointerdown', { button: 0 }))
      view.mediaOverlayFollower!.follow(sentenceAt(5000), false)
      expect(scrollToOffset).not.toHaveBeenCalled()
      window.dispatchEvent(new MouseEvent('pointerup', { button: 0 }))
      view.mediaOverlayFollower!.follow(sentenceAt(5000), false)
      expect(scrollToOffset).not.toHaveBeenCalled()
      vi.advanceTimersByTime(300)
      expect(scrollToOffset).toHaveBeenLastCalledWith(5000 + 20 - 360, true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not centre after letting go of a drag that paused following', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    try {
      const { follow, view, scrollToOffset } = setup()
      view.dispatchEvent(new MouseEvent('pointerdown', { button: 0 }))
      view.mediaOverlayFollower!.follow(sentenceAt(5000), false)
      window.dispatchEvent(new MouseEvent('pointerup', { button: 0 }))
      view.renderer!.start = 3000
      follow.onRelocate('scroll')
      vi.advanceTimersByTime(300)
      expect(follow.paused.value).toBe(true)
      expect(scrollToOffset).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('waits for a scroll that runs on after the release, so it pauses following instead of being undone', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    try {
      const { follow, view, scrollToOffset } = setup()
      view.renderer!.start = 0
      view.dispatchEvent(new MouseEvent('pointerdown', { button: 0 }))
      view.mediaOverlayFollower!.follow(sentenceAt(5000), false)
      window.dispatchEvent(new MouseEvent('pointerup', { button: 0 }))
      vi.advanceTimersByTime(200)
      view.renderer!.start = 700
      vi.advanceTimersByTime(249)
      expect(scrollToOffset).not.toHaveBeenCalled()
      follow.onRelocate('scroll')
      expect(follow.paused.value).toBe(true)
      vi.advanceTimersByTime(1000)
      expect(scrollToOffset).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('swaps no chapter under a held scroll area, and opens the narrated one once let go', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    try {
      const { view, scrollToOffset, reopenCurrent } = setup()
      const follower = view.mediaOverlayFollower!
      expect(follower.keepsPlace(4)).toBe(false)
      view.dispatchEvent(new MouseEvent('pointerdown', { button: 0 }))
      expect(follower.keepsPlace(4)).toBe(true)
      follower.follow(null, false)
      window.dispatchEvent(new MouseEvent('pointerup', { button: 0 }))
      expect(follower.keepsPlace(4)).toBe(true)
      expect(reopenCurrent).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(300)
      expect(reopenCurrent).toHaveBeenCalledTimes(1)
      expect(scrollToOffset).toHaveBeenLastCalledWith(6000 + 20 - 360, false)
      expect(follower.keepsPlace(4)).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reopens nothing after a press during which the narration stayed in its chapter', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    try {
      const { view, reopenCurrent } = setup()
      view.dispatchEvent(new MouseEvent('pointerdown', { button: 0 }))
      view.mediaOverlayFollower!.keepsPlace(3)
      view.mediaOverlayFollower!.follow(null, false)
      window.dispatchEvent(new MouseEvent('pointerup', { button: 0 }))
      await vi.advanceTimersByTimeAsync(300)
      expect(reopenCurrent).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    ['the pointer moves with no button down', () => window.dispatchEvent(new MouseEvent('pointermove', { buttons: 0 }))],
    ['the window loses focus', () => window.dispatchEvent(new Event('blur'))],
  ])('takes a lost release as given when %s', (_, sign) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    try {
      const { view, scrollToOffset } = setup()
      view.dispatchEvent(new MouseEvent('pointerdown', { button: 0 }))
      view.mediaOverlayFollower!.follow(sentenceAt(5000), false)
      window.dispatchEvent(new MouseEvent('pointermove', { buttons: 1 }))
      vi.advanceTimersByTime(1000)
      expect(scrollToOffset).not.toHaveBeenCalled()
      sign()
      vi.advanceTimersByTime(300)
      expect(scrollToOffset).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('is not held up by a release that belongs to no press', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    try {
      const { view, scrollToOffset } = setup()
      view.dispatchEvent(new MouseEvent('pointerdown', { button: 0 }))
      window.dispatchEvent(new MouseEvent('pointerup', { button: 0 }))
      vi.advanceTimersByTime(300)
      window.dispatchEvent(new MouseEvent('pointerup', { button: 0 }))
      view.mediaOverlayFollower!.follow(sentenceAt(5000), false)
      expect(scrollToOffset).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    ['narration stops', (follow: ReturnType<typeof setup>['follow']) => follow.reset()],
    ['the reader closes', (follow: ReturnType<typeof setup>['follow']) => follow.install(null)],
  ])('leaves nothing waiting when %s during a press', (_, end) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    try {
      const { follow, view, scrollToOffset } = setup()
      view.dispatchEvent(new MouseEvent('pointerdown', { button: 0 }))
      view.mediaOverlayFollower!.follow(sentenceAt(5000), false)
      end(follow)
      expect(vi.getTimerCount()).toBe(0)
      window.dispatchEvent(new MouseEvent('pointerup', { button: 0 }))
      expect(vi.getTimerCount()).toBe(0)
      expect(scrollToOffset).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('ends a hold whose release never arrived', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    try {
      const { view, scrollToOffset } = setup()
      view.dispatchEvent(new MouseEvent('pointerdown', { button: 0 }))
      view.mediaOverlayFollower!.follow(sentenceAt(5000), false)
      vi.advanceTimersByTime(10_300)
      expect(scrollToOffset).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('stops listening to a view once another is installed', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000)
    const { follow, view: old, scrollToOffset } = setup()
    const renderer: FollowRenderer = { scrolled: true, size: 800, viewSize: 20_000, getContents: () => [{ index: 3, doc: document }], scrollToOffset }
    const next = Object.assign(new EventTarget(), { renderer }) as EventTarget & FollowView
    follow.install(next)
    renderer.start = 0
    next.mediaOverlayFollower!.follow(sentenceAt(5000), false)
    const target = scrollToOffset.mock.lastCall![0]
    old.dispatchEvent(new MouseEvent('pointerdown', { button: 0 }))
    renderer.start = Math.round(target / 2)
    now.mockReturnValue(1400)
    follow.onRelocate('scroll')
    expect(follow.paused.value).toBe(false)
    now.mockRestore()
  })

  it("forgets an interrupted centring once a tap releases following, so the reader's next scroll counts as theirs", () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000)
    const { follow, view } = setup()
    view.renderer!.start = 0
    view.mediaOverlayFollower!.follow(sentenceAt(5000), false)
    follow.handleUserScroll()
    follow.release()
    view.renderer!.start = 10
    now.mockReturnValue(1200)
    follow.onRelocate('scroll')
    expect(follow.paused.value).toBe(true)
    now.mockRestore()
  })

  it('holds following again when a tap could not move narration', () => {
    const { follow } = setup()
    follow.release()
    follow.hold()
    expect(follow.paused.value).toBe(true)
  })

  it('stays out of the way when read-along is not leading a scrolled view', () => {
    const { follow, view, scrollToOffset } = setup(false)
    view.dispatchEvent(new Event('wheel'))
    expect(follow.paused.value).toBe(false)
    expect(view.mediaOverlayFollower!.keepsPlace(3)).toBe(false)
    view.mediaOverlayFollower!.follow(sentenceAt(5000), false)
    expect(scrollToOffset).not.toHaveBeenCalled()
  })
})

describe('comfort rules', () => {
  const base = { activeClass: '-epub-media-overlay-active', themeHighlight: null, page: { fg: '#000000', bg: '#ffffff', link: '#0066cc' } }

  it('draws the chosen highlight colour, style and strength', () => {
    const filled = comfortCss({ ...base, comfort: { ...EPUB_COMFORT_DEFAULTS, readAlongHighlightColor: '#22aa88', readAlongHighlightOpacity: 0.5 } })
    expect(filled).toContain('.-epub-media-overlay-active')
    expect(filled).toContain('rgba(34, 170, 136, 0.5)')
    const underline = comfortCss({
      ...base,
      comfort: { ...EPUB_COMFORT_DEFAULTS, readAlongHighlightStyle: 'underline', readAlongHighlightColor: '#22aa88' },
    })
    expect(underline).toContain('text-decoration: underline #22aa88')
    expect(comfortCss({ ...base, comfort: { ...EPUB_COMFORT_DEFAULTS, readAlongHighlightStyle: 'bold' } })).toContain('font-weight: 700 !important')
    expect(comfortCss({ ...base, comfort: { ...EPUB_COMFORT_DEFAULTS, readAlongHighlightStyle: 'outline' } })).toContain('outline: 0.12em solid')
  })

  it('adds room around the chapter only while following, so its edges can reach the middle', () => {
    expect(comfortCss({ ...base, comfort: EPUB_COMFORT_DEFAULTS, followRoom: 410 })).toContain('padding-block: 410px !important')
    expect(comfortCss({ ...base, comfort: EPUB_COMFORT_DEFAULTS, followRoom: null })).not.toContain('padding-block')
  })

  it('keeps the narration highlight showing through bold word starts', () => {
    expect(comfortCss({ ...base, comfort: EPUB_COMFORT_DEFAULTS })).toMatch(
      /b\.bo-bionic\[data-bo-inert\] \{[^}]*background-color: transparent !important/,
    )
  })

  it('finds the first paragraph a page shows, even when the page starts between paragraphs', () => {
    document.body.innerHTML = '<section id="sec"><p id="a">One</p><p id="b">Two</p></section>'
    const range = document.createRange()
    range.setStart(document.getElementById('sec')!, 1)
    range.setEnd(document.getElementById('b')!.firstChild!, 2)
    expect(firstBlockIn(range)?.id).toBe('b')
  })

  it('sets very large text ragged instead of justified', () => {
    expect(comfortCss({ ...base, comfort: EPUB_COMFORT_DEFAULTS, largeText: true })).toContain('text-align: start !important')
    expect(comfortCss({ ...base, comfort: EPUB_COMFORT_DEFAULTS, largeText: false })).not.toContain('text-align: start')
  })

  it('owns the narration highlight with untouched settings too, so the sentence and word units always apply', () => {
    expect(comfortCss({ ...base, comfort: EPUB_COMFORT_DEFAULTS })).toContain('html:root body .-epub-media-overlay-active')
  })

  it('uses a custom theme highlight when none is chosen', () => {
    expect(comfortCss({ ...base, themeHighlight: '#ffd54f', comfort: EPUB_COMFORT_DEFAULTS })).toContain('rgba(255, 213, 79, 0.35)')
  })

  it('adds alignment and line focus only when switched on, and leaves line length to the renderer', () => {
    const off = comfortCss({ ...base, comfort: EPUB_COMFORT_DEFAULTS })
    expect(off).not.toContain(LINE_FOCUS_CURRENT_CLASS)
    expect(off).not.toContain('hyphens: none')
    const on = comfortCss({ ...base, comfort: { ...EPUB_COMFORT_DEFAULTS, plainAlignment: true, maxLineChars: 60, lineFocus: true } })
    expect(on).not.toContain('max-inline-size')
    expect(on).toContain('text-align: start !important')
    expect(on).toContain('hyphens: none !important')
    expect(on).toContain(`.${LINE_FOCUS_CURRENT_CLASS}`)
  })
})
