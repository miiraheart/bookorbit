import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { EPUB_COMFORT_DEFAULTS } from '@bookorbit/types'

const apiMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<unknown>>())
vi.mock('@/lib/api', () => ({ api: apiMock, getValidToken: vi.fn<() => Promise<string | null>>(async () => 'token') }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn<() => void>() } }))
vi.mock('@/features/auth/composables/useAuth', () => ({ useAuth: () => ({ user: ref({ id: 1, settings: { syncReaderPreferences: true } }) }) }))

import { useReaderSettings } from '../../shared/composables/useReaderSettings'
import { useReaderState } from '../../epub/composables/useReaderState'
import { useMediaOverlay } from '../../media-overlay/composables/useMediaOverlay'
import type { FoliateRenderer } from '../../epub/composables/useFoliate'
import { useReaderComfort } from '../composables/useReaderComfort'
import { useReadAlongFollow, type FollowRenderer, type FollowView } from '../composables/useReadAlongFollow'
import { applyComfortStyle, comfortCss, setLineFocus } from '../lib/comfort-css'

/**
 * The three aids proven broken in a browser on 2026-12-12 (highlight under `body *`, a line length
 * limit that changed nothing, line focus dimming the whole page) all passed the suite of the day,
 * which checked strings. These tests check outcomes: computed style of the generated CSS in a real
 * document, and the attribute the renderer actually receives. The highlight case lives in
 * narration-highlight.spec.ts; line focus geometry in reading-aids.spec.ts.
 */

function sentenceAt(top: number): Element {
  const el = document.createElement('span')
  document.body.append(el)
  el.getBoundingClientRect = () => ({ top, height: 40, bottom: top + 40, left: 0, right: 100, width: 100, x: 0, y: top, toJSON: () => ({}) })
  return el
}

function follower(reducedMotion?: () => boolean) {
  const scrollToOffset = vi.fn<(offset: number, smooth?: boolean) => boolean>(() => true)
  const renderer: FollowRenderer = { scrolled: true, size: 800, viewSize: 20_000, getContents: () => [{ index: 3, doc: document }], scrollToOffset }
  const view = Object.assign(new EventTarget(), { renderer }) as EventTarget & FollowView
  const follow = useReadAlongFollow({ active: () => true, position: () => 'middle', reopenCurrent: async () => null, reducedMotion })
  follow.install(view)
  return { view, scrollToOffset }
}

describe('reduced motion, switched on', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('moves to the next sentence without animation when the option says motion is reduced', () => {
    const { view, scrollToOffset } = follower(() => true)
    view.mediaOverlayFollower!.follow(sentenceAt(5000), false)
    expect(scrollToOffset).toHaveBeenLastCalledWith(expect.any(Number), false)
  })

  it('reads the reader system setting when no option is given', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)' }))
    const reduced = follower()
    reduced.view.mediaOverlayFollower!.follow(sentenceAt(5000), false)
    expect(reduced.scrollToOffset).toHaveBeenLastCalledWith(expect.any(Number), false)

    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const moving = follower()
    moving.view.mediaOverlayFollower!.follow(sentenceAt(5000), false)
    expect(moving.scrollToOffset).toHaveBeenLastCalledWith(expect.any(Number), true)
  })

  it('fades line focus only inside a no-preference media rule, and the fade does apply there', () => {
    document.head.innerHTML = ''
    document.body.className = ''
    document.body.innerHTML = '<p id="a">One</p><p id="b">Two</p>'
    applyComfortStyle(
      document,
      comfortCss({ comfort: { ...EPUB_COMFORT_DEFAULTS, lineFocus: true }, activeClass: 'x', themeHighlight: null, page: null }),
    )
    const sheet = (document.getElementById('bo-reader-comfort') as HTMLStyleElement).sheet!
    const rules = Array.from(sheet.cssRules)
    const fades = rules.filter((rule) => rule.cssText.includes('transition'))
    expect(fades.length).toBeGreaterThan(0)
    for (const rule of fades) {
      expect(rule).toBeInstanceOf(CSSMediaRule)
      expect((rule as CSSMediaRule).conditionText).toBe('(prefers-reduced-motion: no-preference)')
    }
    setLineFocus(document, document.getElementById('a'))
    expect(getComputedStyle(document.getElementById('b')!).transition).toContain('opacity')
  })
})

describe('line length limit reaches the renderer', () => {
  beforeEach(() => {
    localStorage.clear()
    apiMock.mockReset()
    apiMock.mockResolvedValue({ ok: false, json: async () => ({}) })
  })

  async function pageWidth(maxLineChars: number | null, flow: 'paginated' | 'scrolled'): Promise<string | undefined> {
    const readerState = useReaderState()
    readerState.setFlow(flow)
    const attributes: Record<string, string> = {}
    const renderer = Object.assign(new EventTarget(), {
      setAttribute: (name: string, value: string) => (attributes[name] = value),
      removeAttribute: (name: string) => delete attributes[name],
      getContents: () => [],
    }) as unknown as FoliateRenderer
    let api!: ReturnType<typeof useReaderComfort>
    const wrapper = mount(
      defineComponent({
        setup() {
          api = useReaderComfort({
            bookSettings: useReaderSettings(40, 'epub'),
            readerState,
            mediaOverlay: useMediaOverlay(),
            shouldApplyStyles: ref(true),
            isFixedLayout: ref(false),
            containerRef: ref(null),
            foliateView: ref(null),
            getRenderer: () => renderer,
            mediaActiveClass: ref(null),
            redrawAnnotations: () => {},
            applyLook: () => {},
            reapplyRenderer: () => readerState.applyToRenderer(renderer, api.rendererOptions()),
            goTo: () => undefined,
          })
          return () => null
        },
      }),
    )
    api.updateComfort({ maxLineChars })
    await nextTick()
    readerState.applyToRenderer(renderer, api.rendererOptions())
    wrapper.unmount()
    return attributes['max-inline-size']
  }

  it('gives the renderer the widths measured in the browser for 30 characters at 16 px', async () => {
    expect(await pageWidth(30, 'scrolled')).toBe('240px')
    expect(await pageWidth(30, 'paginated')).toBe('268px')
  })

  it('measures the chapter that just loaded once its frame is shown, and not again for a chapter already left', async () => {
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => frames.push(callback))
    const chapter = (size: number) => {
      const frame = document.createElement('iframe')
      document.body.append(frame)
      const doc = frame.contentDocument!
      doc.body.innerHTML = '<p>Text</p>'
      vi.spyOn(doc.defaultView!.Element.prototype, 'getBoundingClientRect').mockImplementation(() =>
        frame.style.display === 'none' ? ({ width: 0 } as DOMRect) : ({ width: size } as DOMRect),
      )
      return { frame, doc }
    }
    const before = chapter(500)
    const loaded = chapter(300)
    const beforeFonts = Object.assign(new EventTarget(), { ready: new Promise<void>(() => {}) })
    Object.defineProperty(before.doc, 'fonts', { value: beforeFonts })
    let contents = [{ index: 0, doc: before.doc }]
    const readerState = useReaderState()
    readerState.setFlow('scrolled')
    const attributes: Record<string, string> = {}
    const renderer = Object.assign(new EventTarget(), {
      setAttribute: (name: string, value: string) => (attributes[name] = value),
      removeAttribute: (name: string) => delete attributes[name],
      // As the renderer does: during the load event it already lists the chapter that loads.
      getContents: () => contents,
    }) as unknown as FoliateRenderer
    let api!: ReturnType<typeof useReaderComfort>
    const wrapper = mount(
      defineComponent({
        setup() {
          api = useReaderComfort({
            bookSettings: useReaderSettings(43, 'epub'),
            readerState,
            mediaOverlay: useMediaOverlay(),
            shouldApplyStyles: ref(true),
            isFixedLayout: ref(false),
            containerRef: ref(null),
            foliateView: ref(null),
            getRenderer: () => renderer,
            mediaActiveClass: ref(null),
            redrawAnnotations: () => {},
            applyLook: () => {},
            reapplyRenderer: () => readerState.applyToRenderer(renderer, api.rendererOptions()),
            goTo: () => undefined,
          })
          return () => null
        },
      }),
    )
    api.updateComfort({ maxLineChars: 30 })
    await nextTick()
    api.onChapterLoad(before.doc, 0)
    for (const callback of frames.splice(0)) callback(0)
    contents = [{ index: 1, doc: loaded.doc }]
    loaded.frame.style.display = 'none'
    api.onChapterLoad(loaded.doc, 1)
    loaded.frame.style.display = 'block'
    for (const callback of frames.splice(0)) callback(0)
    await nextTick()
    // A font of the chapter just left finishes loading: the chapter on screen keeps its own measure.
    beforeFonts.dispatchEvent(new Event('loadingdone'))
    await nextTick()
    readerState.applyToRenderer(renderer, api.rendererOptions())
    expect(attributes['max-inline-size']).toBe('300px')
    wrapper.unmount()
    before.frame.remove()
    loaded.frame.remove()
    vi.restoreAllMocks()
  })

  it('leaves the page width setting alone when no limit is set', async () => {
    expect(await pageWidth(null, 'paginated')).toBe('720px')
  })
})

describe('switching bold word starts on in the middle of a chapter', () => {
  let CFI: { fromRange: (range: Range) => string; toRange: (doc: Document, parts: unknown) => Range; parse: (cfi: string) => unknown }

  beforeAll(async () => {
    Object.assign(globalThis, { NodeFilter: window.NodeFilter, Node: window.Node })
    const path = '../../../../../public/assets/foliate/epubcfi.js'
    CFI = (await import(/* @vite-ignore */ path)) as typeof CFI
  })

  function rangeIn(chapter: Document) {
    const range = chapter.createRange()
    range.selectNodeContents(chapter.querySelector('p')!)
    return range
  }

  function mountWithChapter(sectionOnScreen: number) {
    localStorage.clear()
    apiMock.mockResolvedValue({ ok: false, json: async () => ({}) })
    const chapter = document.implementation.createHTMLDocument('')
    chapter.body.innerHTML = '<p>Several words to embolden here</p>'
    // The place read before the change, as foliate saves it (a point at the start of a word) and resolves it.
    const start = chapter.createRange()
    start.setStart(chapter.body.firstChild!.firstChild!, 'Several '.length)
    start.collapse(true)
    const before = CFI.fromRange(start)
    const textBefore = (range: Range) => {
      const before = range.startContainer.ownerDocument!.createRange()
      before.setStart(range.startContainer.ownerDocument!.body, 0)
      before.setEnd(range.startContainer, range.startOffset)
      return before.toString()
    }
    let place: Range | Element | null = null
    const holdPlace = (held: Range | Element) => {
      place = held
    }
    const reanchor = vi.fn<(anchor: Range | Element) => Promise<void>>(async (anchor) => {
      place = anchor
    })
    const renderer = Object.assign(new EventTarget(), {
      setAttribute: () => {},
      removeAttribute: () => {},
      getContents: () => [{ index: sectionOnScreen, doc: chapter }],
      reanchor,
    })
    Object.defineProperty(renderer, 'place', { get: () => place })
    const resolveNavigation = vi.fn<(cfi: string) => { index: number; anchor: (doc: Document) => Range | null }>((cfi: string) => ({
      index: cfi.includes('|') ? Number(cfi.split('|')[0]) : 2,
      anchor: (doc: Document) => (doc === chapter && cfi !== 'after' ? CFI.toRange(doc, CFI.parse(cfi.split('|').at(-1)!)) : null),
    }))
    // The place the view reports moves once the text changed, as the collapsed anchor would make it.
    const view = Object.assign(new EventTarget(), {
      resolveNavigation,
      getCFI: (index: number, range: Range) => `${index}|${CFI.fromRange(range)}`,
      redrawSearchResults: vi.fn<() => void>(),
    })
    Object.defineProperty(view, 'lastLocation', { get: () => ({ cfi: chapter.querySelector('b') ? 'after' : before }) })
    const goTo = vi.fn<(target: string) => undefined>()
    const redrawAnnotations = vi.fn<() => void>()
    let api!: ReturnType<typeof useReaderComfort>
    const wrapper = mount(
      defineComponent({
        setup() {
          api = useReaderComfort({
            bookSettings: useReaderSettings(45, 'epub'),
            readerState: useReaderState(),
            mediaOverlay: useMediaOverlay(),
            shouldApplyStyles: ref(true),
            isFixedLayout: ref(false),
            containerRef: ref(null),
            foliateView: ref(view as never),
            getRenderer: () => renderer as unknown as FoliateRenderer,
            mediaActiveClass: ref(null),
            redrawAnnotations,
            applyLook: () => {},
            reapplyRenderer: () => {},
            goTo,
          })
          return () => null
        },
      }),
    )
    api.onChapterLoad(chapter, sectionOnScreen)
    return { api, wrapper, chapter, textBefore, holdPlace, reanchor, resolveNavigation, view, goTo, redrawAnnotations }
  }

  it('puts the place read before the change back as a reflow does, not as a move that saves progress', async () => {
    const { api, wrapper, chapter, textBefore, reanchor, resolveNavigation, goTo, redrawAnnotations, view } = mountWithChapter(2)
    api.updateComfort({ bionicReading: true })
    await nextTick()
    expect(chapter.querySelector('b')).not.toBeNull()
    expect(resolveNavigation).toHaveBeenCalledWith(expect.stringMatching(/^epubcfi\(/))
    expect(reanchor).toHaveBeenCalledTimes(1)
    const anchor = reanchor.mock.calls[0]![0] as Range
    expect(anchor.startContainer.isConnected).toBe(true)
    expect(textBefore(anchor)).toBe('Several ')
    // Inside the word, not at the end of the space before it: foliate shows a point at a node end as its whole paragraph.
    expect(anchor.startOffset).toBeLessThan((anchor.startContainer as Text).length)
    expect(goTo).not.toHaveBeenCalled()
    expect(redrawAnnotations).toHaveBeenCalled()
    expect(view.redrawSearchResults).toHaveBeenCalled()
    wrapper.unmount()
  })

  it('puts the same place back when the aid is switched off again, though the page now starts earlier', async () => {
    const { api, wrapper, chapter, textBefore, reanchor } = mountWithChapter(2)
    api.updateComfort({ bionicReading: true })
    await nextTick()
    api.updateComfort({ bionicReading: false })
    await nextTick()
    expect(chapter.querySelector('b')).toBeNull()
    expect(reanchor).toHaveBeenCalledTimes(2)
    expect(textBefore(reanchor.mock.calls[1]![0] as Range)).toBe('Several ')
    wrapper.unmount()
  })

  it('puts back the very element a link or narration left, over ten pairs of switches', async () => {
    const { api, wrapper, chapter, holdPlace, reanchor } = mountWithChapter(2)
    const spoken = chapter.createElement('span')
    spoken.textContent = 'The spoken sentence'
    chapter.querySelector('p')!.append(' ', spoken)
    holdPlace(spoken)
    for (let pair = 0; pair < 10; pair++) {
      api.updateComfort({ bionicReading: true })
      await nextTick()
      api.updateComfort({ bionicReading: false })
      await nextTick()
    }
    expect(reanchor).toHaveBeenCalledTimes(20)
    expect(reanchor.mock.calls.every(([anchor]) => anchor === spoken)).toBe(true)
    wrapper.unmount()
  })

  it.each([
    ['nothing', () => null],
    ['a range', (chapter: Document) => rangeIn(chapter)],
    ['an element', (chapter: Document) => chapter.querySelector('p')],
  ] as const)('leaves the view alone when another chapter is coming onto the screen, with %s held in the old one', async (_label, placeIn) => {
    const { api, wrapper, chapter, holdPlace, reanchor, goTo } = mountWithChapter(3)
    const held = placeIn(chapter)
    if (held) holdPlace(held)
    api.updateComfort({ bionicReading: true })
    await nextTick()
    expect(reanchor).not.toHaveBeenCalled()
    expect(goTo).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('leaves the view alone when a setting changes no text', async () => {
    const { api, wrapper, reanchor } = mountWithChapter(2)
    api.updateComfort({ lineFocus: true })
    await nextTick()
    expect(reanchor).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
