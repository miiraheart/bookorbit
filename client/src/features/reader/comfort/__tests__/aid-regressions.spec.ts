import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { EPUB_COMFORT_DEFAULTS } from '@bookorbit/types'

const apiMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<unknown>>())
vi.mock('@/lib/api', () => ({ api: apiMock }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn<() => void>() } }))
vi.mock('@/features/auth/composables/useAuth', () => ({ useAuth: () => ({ user: ref({ id: 1, settings: { syncReaderPreferences: true } }) }) }))

import { useReaderSettings } from '../../shared/composables/useReaderSettings'
import { useReaderState } from '../../epub/composables/useReaderState'
import { useMediaOverlay } from '../../media-overlay/composables/useMediaOverlay'
import type { FoliateRenderer } from '../../epub/composables/useFoliate'
import { useReaderComfort } from '../composables/useReaderComfort'
import { useReadAlongFollow, type FollowRenderer, type FollowView } from '../composables/useReadAlongFollow'
import { useVoiceLead } from '../composables/useVoiceLead'
import { applyComfortStyle, comfortCss, LINE_FOCUS_CURRENT_CLASS, setLineFocus } from '../lib/comfort-css'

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

  it('leaves the page width setting alone when no limit is set', async () => {
    expect(await pageWidth(null, 'paginated')).toBe('720px')
  })
})

describe('the reading aids when the reader closes', () => {
  const overlay = useMediaOverlay()

  beforeEach(() => {
    overlay.setRate(1)
    localStorage.clear()
    apiMock.mockReset()
    apiMock.mockResolvedValue({ ok: false, json: async () => ({}) })
  })

  afterEach(() => overlay.stop())

  function startNarration() {
    const player = Object.assign(new EventTarget(), {
      start: vi.fn<() => void>(),
      pause: vi.fn<() => void>(),
      stop: vi.fn<() => void>(),
      setRate: vi.fn<() => void>(),
      setVolume: vi.fn<() => void>(),
    })
    overlay.start(player as never, () => undefined, { bookId: 1, bookFileId: 2, title: 'Book', author: null, coverUrl: null } as never)
  }

  function mountComfort() {
    const bookSettings = useReaderSettings(44, 'epub')
    const saved = vi.spyOn(bookSettings, 'updateAccountSettings')
    const renderer = Object.assign(new EventTarget(), { setAttribute: () => {}, removeAttribute: () => {}, getContents: () => [] })
    let api!: ReturnType<typeof useReaderComfort>
    const wrapper = mount(
      defineComponent({
        setup() {
          api = useReaderComfort({
            bookSettings,
            readerState: useReaderState(),
            mediaOverlay: overlay,
            shouldApplyStyles: ref(true),
            isFixedLayout: ref(false),
            containerRef: ref(null),
            foliateView: ref(null),
            getRenderer: () => renderer as unknown as FoliateRenderer,
            mediaActiveClass: ref(null),
            redrawAnnotations: () => {},
            applyLook: () => {},
            reapplyRenderer: () => {},
            goTo: () => undefined,
          })
          return () => null
        },
      }),
    )
    return { api, wrapper, saved, renderer }
  }

  it('saves a speed change made just before closing', async () => {
    const { wrapper, saved } = mountComfort()
    startNarration()
    overlay.setRate(1.5)
    await nextTick()
    wrapper.unmount()
    expect(saved).toHaveBeenCalledWith({ readAlongRate: 1.5 })
  })

  it('keeps a speed change made just before narration starts again', async () => {
    const { api, wrapper } = mountComfort()
    startNarration()
    overlay.setRate(1.5)
    await nextTick()
    api.beforeNarration()
    expect(overlay.rate.value).toBe(1.5)
    wrapper.unmount()
  })

  it('stops listening to the chapters and the renderer once closed, a chapter in its own frame included', () => {
    const { api, wrapper, renderer } = mountComfort()
    const frameEl = document.createElement('iframe')
    document.body.append(frameEl)
    const chapter = frameEl.contentDocument!
    chapter.body.innerHTML = '<p id="a">One</p><p id="b">Two</p>'
    api.updateComfort({ lineFocus: true })
    api.onChapterLoad(chapter, 0)
    const lit = () => chapter.querySelector(`.${LINE_FOCUS_CURRENT_CLASS}`)?.id
    expect(lit()).toBe('a')
    wrapper.unmount()

    const frame = vi.spyOn(window, 'requestAnimationFrame')
    renderer.dispatchEvent(new Event('scroll'))
    const ChapterEvent = (chapter.defaultView as unknown as { Event: typeof Event }).Event
    chapter.getElementById('b')!.dispatchEvent(new ChapterEvent('pointermove', { bubbles: true }))
    expect(frame).not.toHaveBeenCalled()
    expect(lit()).toBe('a')
    frameEl.remove()
  })
})

describe('the voice lead while the tab is hidden', () => {
  it('queues one frame for many sentences, not one each', async () => {
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => frames.push(callback))
    const mediaOverlay = {
      isActive: ref(true),
      isPlaying: ref(true),
      currentFragment: ref<string | null>(null),
      currentSectionIndex: ref<number | null>(0),
    }
    const voice = useVoiceLead({ mediaOverlay: mediaOverlay as never, followPaused: () => false, docs: () => [], sectionOf: () => undefined })
    voice.connect({ onSentence: vi.fn<() => void>(), showSentence: vi.fn<() => void>() })
    for (let index = 0; index < 5; index++) {
      mediaOverlay.currentFragment.value = `ch.xhtml#s${index}`
      await nextTick()
    }
    expect(frames).toHaveLength(1)
    vi.restoreAllMocks()
  })
})
