import { describe, expect, it, vi } from 'vitest'
import { EPUB_COMFORT_DEFAULTS } from '@bookorbit/types'
import { useReadAlongFollow, type FollowRenderer, type FollowView } from '../composables/useReadAlongFollow'
import { comfortCss, LINE_FOCUS_CURRENT_CLASS } from '../lib/comfort-css'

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
  })

  it('reopens the narrated chapter when the reader scrolled out of it', async () => {
    const { follow, view, scrollToOffset, reopenCurrent } = setup()
    view.dispatchEvent(new Event('touchmove'))
    expect(follow.paused.value).toBe(true)
    await follow.resume()
    expect(reopenCurrent).toHaveBeenCalled()
    expect(scrollToOffset).toHaveBeenLastCalledWith(6000 + 20 - 360, false)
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
  const base = { activeClass: '-epub-media-overlay-active', themeHighlight: null, page: { fg: '#000000', bg: '#ffffff', isDark: false } }

  it('draws the chosen highlight colour, style and strength', () => {
    const filled = comfortCss({ ...base, comfort: { ...EPUB_COMFORT_DEFAULTS, readAlongHighlightColor: '#22aa88', readAlongHighlightOpacity: 0.5 } })
    expect(filled).toContain('.-epub-media-overlay-active')
    expect(filled).toContain('color-mix(in srgb, #22aa88 50%, transparent)')
    const underline = comfortCss({ ...base, comfort: { ...EPUB_COMFORT_DEFAULTS, readAlongHighlightStyle: 'underline', readAlongHighlightColor: '#22aa88' } })
    expect(underline).toContain('text-decoration: underline #22aa88')
    expect(comfortCss({ ...base, comfort: { ...EPUB_COMFORT_DEFAULTS, readAlongHighlightStyle: 'bold' } })).toContain('font-weight: 700 !important')
    expect(comfortCss({ ...base, comfort: { ...EPUB_COMFORT_DEFAULTS, readAlongHighlightStyle: 'outline' } })).toContain('outline: 0.12em solid')
  })

  it('uses a custom theme highlight when none is chosen', () => {
    expect(comfortCss({ ...base, themeHighlight: '#ffd54f', comfort: EPUB_COMFORT_DEFAULTS })).toContain('#ffd54f')
  })

  it('adds alignment, line length and line focus only when switched on', () => {
    const off = comfortCss({ ...base, comfort: EPUB_COMFORT_DEFAULTS })
    expect(off).not.toContain('max-inline-size')
    expect(off).not.toContain(LINE_FOCUS_CURRENT_CLASS)
    expect(off).not.toContain('hyphens: manual')
    const on = comfortCss({ ...base, comfort: { ...EPUB_COMFORT_DEFAULTS, plainAlignment: true, maxLineChars: 60, lineFocus: true } })
    expect(on).toContain('max-inline-size: 60ch')
    expect(on).toContain('text-align: start !important')
    expect(on).toContain('hyphens: manual !important')
    expect(on).toContain(`.${LINE_FOCUS_CURRENT_CLASS}`)
  })
})
