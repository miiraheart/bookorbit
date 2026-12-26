import { describe, expect, it, vi } from 'vitest'
import { EPUB_COMFORT_DEFAULTS } from '@bookorbit/types'
import { useReadAlongFollow, type FollowRenderer, type FollowView } from '../composables/useReadAlongFollow'
import { comfortCss, firstBlockIn, LINE_FOCUS_CURRENT_CLASS } from '../lib/comfort-css'

function sentenceAt(top: number, height = 40, doc = document): Element {
  const el = doc.createElement('span')
  doc.body.append(el)
  el.getBoundingClientRect = () => ({ top, height, bottom: top + height, left: 0, right: 100, width: 100, x: 0, y: top, toJSON: () => ({}) })
  return el
}

function setup(active = true) {
  const scrollToOffset = vi.fn<(offset: number, smooth?: boolean) => boolean>(() => true)
  const scrollToAnchor = vi.fn<(anchor: Element) => void>()
  const renderer: FollowRenderer = {
    scrolled: true,
    size: 800,
    viewSize: 20_000,
    getContents: () => [{ index: 3, doc: document }],
    scrollToOffset,
    scrollToAnchor,
  }
  const view = Object.assign(new EventTarget(), { renderer }) as EventTarget & FollowView
  const reopenCurrent = vi.fn<() => Promise<Element | null>>(async () => sentenceAt(6000))
  const follow = useReadAlongFollow({ active: () => active, position: () => 'middle', reopenCurrent, reducedMotion: () => false })
  follow.install(view)
  return { follow, view, renderer, scrollToOffset, scrollToAnchor, reopenCurrent }
}

/** A vertical chapter's scrolled view: the follower cannot centre in it, so the page shows the sentence. */
function setupVertical(reopened: Element | null = null) {
  const scrollToAnchor = vi.fn<(anchor: Element) => void>()
  const renderer: FollowRenderer = {
    scrolled: true,
    scrollProp: 'scrollLeft',
    size: 800,
    viewSize: 20_000,
    getContents: () => [{ index: 3, doc: document }],
    scrollToOffset: () => false,
    scrollToAnchor,
  }
  const view = Object.assign(new EventTarget(), { renderer }) as EventTarget & FollowView
  const reopenCurrent = vi.fn<() => Promise<Element | null>>(async () => reopened)
  const follow = useReadAlongFollow({ active: () => true, position: () => 'middle', reopenCurrent, reducedMotion: () => false })
  follow.install(view)
  return { follow, view, renderer, scrollToAnchor, reopenCurrent }
}

/** The page has moved on to another chapter: only `doc` is laid out now. */
function showOnly(renderer: FollowRenderer, doc: Document) {
  renderer.getContents = () => [{ index: 4, doc }]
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

  it('brings the narrated sentence back into view in a vertical chapter when following resumes', async () => {
    const scrollToAnchor = vi.fn<(anchor: Element) => void>()
    const renderer: FollowRenderer = {
      scrolled: true,
      scrollProp: 'scrollLeft',
      size: 800,
      viewSize: 20_000,
      scrollToOffset: () => false,
      scrollToAnchor,
    }
    const view = Object.assign(new EventTarget(), { renderer }) as EventTarget & FollowView
    const follow = useReadAlongFollow({ active: () => true, position: () => 'middle', reopenCurrent: async () => null, reducedMotion: () => false })
    follow.install(view)
    const sentence = sentenceAt(5000)
    view.mediaOverlayFollower!.follow(sentence, false)
    follow.hold()
    await follow.resume()
    expect(scrollToAnchor).toHaveBeenCalledWith(sentence)
    expect(follow.paused.value).toBe(false)
  })

  it('reopens the narrated sentence in a vertical chapter when the last one was left behind', async () => {
    const reopened = sentenceAt(7000)
    const { follow, view, renderer, scrollToAnchor, reopenCurrent } = setupVertical(reopened)
    view.mediaOverlayFollower!.follow(sentenceAt(5000), false)
    follow.hold()
    showOnly(renderer, document.implementation.createHTMLDocument('next chapter'))
    await follow.resume()
    expect(reopenCurrent).toHaveBeenCalledTimes(1)
    expect(scrollToAnchor).toHaveBeenCalledTimes(1)
    expect(scrollToAnchor).toHaveBeenCalledWith(reopened)
  })

  it('reopens the narrated sentence in a vertical chapter when none was narrated yet', async () => {
    const reopened = sentenceAt(7000)
    const { follow, scrollToAnchor, reopenCurrent } = setupVertical(reopened)
    follow.hold()
    await follow.resume()
    expect(reopenCurrent).toHaveBeenCalledTimes(1)
    expect(scrollToAnchor).toHaveBeenCalledWith(reopened)
  })

  it('centres the reopened sentence, not one from a chapter no longer shown', async () => {
    const { follow, view, renderer, scrollToOffset, scrollToAnchor, reopenCurrent } = setup()
    view.mediaOverlayFollower!.follow(sentenceAt(5000), false)
    follow.hold()
    scrollToOffset.mockClear()
    const next = document.implementation.createHTMLDocument('next chapter')
    showOnly(renderer, next)
    follow.release()
    follow.recentre()
    expect(scrollToOffset).not.toHaveBeenCalled()
    reopenCurrent.mockResolvedValue(sentenceAt(8000, 40, next))
    await follow.resume()
    expect(reopenCurrent).toHaveBeenCalledTimes(1)
    expect(scrollToAnchor).not.toHaveBeenCalled()
    expect(scrollToOffset).toHaveBeenCalledTimes(1)
    expect(scrollToOffset).toHaveBeenLastCalledWith(8000 + 20 - 360, false)
  })

  it.each([
    ['the reader scrolls away again', (follow: ReturnType<typeof setup>['follow']) => follow.handleUserScroll()],
    ['narration stops', (follow: ReturnType<typeof setup>['follow']) => follow.reset()],
  ])('moves nothing when %s while the narrated chapter is reopening', async (_, overtake) => {
    const { follow, scrollToOffset, reopenCurrent } = setup()
    let reopened!: (el: Element) => void
    reopenCurrent.mockReturnValue(new Promise((resolve) => (reopened = resolve)))
    follow.hold()
    const resuming = follow.resume()
    overtake(follow)
    reopened(sentenceAt(7000))
    await resuming
    follow.recentre()
    expect(scrollToOffset).not.toHaveBeenCalled()
  })

  it('jumps without animation after a chapter change, and when motion is reduced', () => {
    const { view, scrollToOffset } = setup()
    view.mediaOverlayFollower!.follow(sentenceAt(100), true)
    expect(scrollToOffset).toHaveBeenLastCalledWith(0, false)
  })

  it('pauses when the reader scrolls by hand, holds still, and resumes from the back button', async () => {
    const { follow, view, scrollToOffset, scrollToAnchor } = setup()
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
    expect(scrollToAnchor).not.toHaveBeenCalled()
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
