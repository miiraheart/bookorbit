import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { EPUB_COMFORT_DEFAULTS, type EpubComfortSettings } from '@bookorbit/types'

const apiMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<unknown>>())
const size = vi.hoisted(() => ({ width: null as unknown as { value: number }, height: null as unknown as { value: number } }))
vi.mock('@/lib/api', () => ({ api: apiMock }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn<() => void>() } }))
vi.mock('@/features/auth/composables/useAuth', () => ({ useAuth: () => ({ user: ref({ id: 1, settings: { syncReaderPreferences: true } }) }) }))
vi.mock('@vueuse/core', async (original) => {
  const actual = await original<typeof import('@vueuse/core')>()
  const { ref: vueRef } = await import('vue')
  size.width = vueRef(1000)
  size.height = vueRef(600)
  return { ...actual, useElementSize: () => size }
})

import { useReaderSettings } from '../../shared/composables/useReaderSettings'
import { useReaderState } from '../../epub/composables/useReaderState'
import { useMediaOverlay } from '../../media-overlay/composables/useMediaOverlay'
import type { FoliateRenderer } from '../../epub/composables/useFoliate'
import { useReaderComfort, type SpokenText } from '../composables/useReaderComfort'
import { useReadingAids } from '../composables/useReadingAids'
import { blockAtLine, comfortCss, LINE_FOCUS_CURRENT_CLASS, spokenBlockOf } from '../lib/comfort-css'
import ReaderComfortOverlays from '../components/ReaderComfortOverlays.vue'

const page = { fg: '#000000', bg: '#ffffff', link: '#0066cc' }
const isCurrent = (doc: Document, id: string) => doc.getElementById(id)!.classList.contains(LINE_FOCUS_CURRENT_CLASS)

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect
}

/** The line boxes of each paragraph's text, by paragraph id, as the page would lay them out. */
const lines = new Map<string, DOMRect[]>()

function rangeOver(doc: Document, id: string, rects: DOMRect[] = []): Range {
  lines.set(id, rects)
  const range = doc.createRange()
  range.selectNodeContents(doc.getElementById(id)!)
  return range
}

function bookArea(): HTMLElement {
  const host = document.createElement('div')
  Object.defineProperty(host, 'clientHeight', { value: 600 })
  Object.defineProperty(host, 'clientWidth', { value: 1000 })
  host.getBoundingClientRect = () => rect(0, 0, 1000, 600)
  const frame = document.createElement('iframe')
  frame.getBoundingClientRect = () => rect(0, 0, 1000, 600)
  vi.spyOn(document.defaultView!, 'frameElement', 'get').mockReturnValue(frame)
  return host
}

beforeEach(() => {
  lines.clear()
  Object.defineProperty(Range.prototype, 'getClientRects', {
    configurable: true,
    writable: true,
    value(this: Range) {
      return (lines.get(this.startContainer.parentElement?.closest('p')?.id ?? '') ?? []) as unknown as DOMRectList
    },
  })
  document.head.innerHTML = ''
  document.body.className = ''
  document.body.innerHTML = '<p id="a">One</p><p id="b"><span id="w">Two</span></p><p id="c">Three</p>'
  document.getElementById('a')!.getBoundingClientRect = () => rect(0, 0, 600, 24)
  document.getElementById('w')!.getBoundingClientRect = () => rect(0, 100, 60, 24)
  document.getElementById('c')!.getBoundingClientRect = () => rect(0, 300, 600, 24)
})

afterEach(() => {
  vi.restoreAllMocks()
  delete (Range.prototype as { getClientRects?: unknown }).getClientRects
})

describe('reading aids off narration', () => {
  let comfort: EpubComfortSettings

  function aids(host: HTMLElement) {
    return useReadingAids({
      comfort: () => comfort,
      css: () => comfortCss({ comfort, activeClass: 'x', themeHighlight: null, page }),
      docs: () => [document],
      host: () => host,
      allowsBionic: () => true,
      narrating: () => false,
      narrated: () => null,
      scrolled: () => false,
    })
  }

  beforeEach(() => {
    comfort = { ...EPUB_COMFORT_DEFAULTS, lineFocus: true, readingRuler: true }
  })

  it('moves line focus and the ruler to a sentence stepped to while paused, and holds them through its own relocation', () => {
    const reading = aids(bookArea())
    reading.attach(document)
    document.getElementById('a')!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 10, clientY: 10 }))

    reading.showSentence(document.getElementById('w'))
    expect(isCurrent(document, 'b')).toBe(true)
    const band = reading.band.value!
    expect(band.top + band.height / 2).toBe(112)

    reading.onRelocate(rangeOver(document, 'b'))
    expect(isCurrent(document, 'b')).toBe(true)
    expect(reading.band.value!.top + reading.band.value!.height / 2).toBe(112)

    reading.onRelocate(rangeOver(document, 'c', [rect(0, 300, 600, 24)]))
    expect(isCurrent(document, 'c')).toBe(true)
  })

  it('puts the ruler on the first line of a new page instead of veiling it from where the pointer was', () => {
    const reading = aids(bookArea())
    reading.attach(document)
    document.getElementById('a')!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 10, clientY: 10 }))

    reading.onRelocate(rangeOver(document, 'c', [rect(-900, 20, 600, 24), rect(0, 300, 600, 24)]))

    const band = reading.band.value!
    expect(band.top + band.height / 2).toBe(312)
  })

  it('leaves the column of a paragraph that runs on from the turned page, instead of veiling the new page', () => {
    document.getElementById('b')!.getClientRects = () => [rect(-900, 100, 440, 24), rect(0, 0, 440, 24)] as unknown as DOMRectList
    const reading = aids(bookArea())
    reading.attach(document)
    document.getElementById('w')!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: -800, clientY: 112 }))

    reading.onRelocate(rangeOver(document, 'b', [rect(-900, 100, 440, 24), rect(0, 0, 440, 24)]))

    const band = reading.band.value!
    expect(band.left).toBeGreaterThanOrEqual(0)
    expect(band.top + band.height / 2).toBe(12)
  })

  it('measures the first line from the text, never from a whole paragraph box the range also reports', () => {
    lines.set('a', [rect(0, 40, 300, 24)])
    const reading = aids(bookArea())
    reading.attach(document)
    const page = document.createRange()
    page.selectNodeContents(document.body)
    page.getClientRects = () => [rect(0, 40, 600, 300), rect(0, 40, 300, 24)] as unknown as DOMRectList
    reading.onRelocate(page)

    const band = reading.band.value!
    expect(band.height).toBeLessThan(100)
    expect(band.top + band.height / 2).toBe(52)
  })

  it('sizes the first-line band from the paragraph that line is in, not from one clipped above it', () => {
    document.getElementById('a')!.style.lineHeight = '72px'
    lines.set('a', [rect(0, -60, 600, 72)])
    lines.set('c', [rect(0, 300, 600, 24)])
    const reading = aids(bookArea())
    reading.attach(document)
    const page = document.createRange()
    page.selectNodeContents(document.body)
    reading.onRelocate(page)

    const band = reading.band.value!
    expect(band.height).toBeLessThan(50)
    expect(band.top + band.height / 2).toBe(312)
  })

  it('stops looking for the first line at the end of the page, however long the chapter runs on', () => {
    document.body.insertAdjacentHTML('beforeend', Array.from({ length: 400 }, (_, i) => `<p>Later ${i}</p>`).join(''))
    const reading = aids(bookArea())
    reading.attach(document)
    const page = document.createRange()
    page.setStart(document.getElementById('a')!, 0)
    page.setEnd(document.getElementById('b')!, 1)
    const checked = vi.spyOn(Range.prototype, 'intersectsNode')
    reading.onRelocate(page)
    expect(checked.mock.calls.length).toBeLessThan(20)
  })

  it('shows the ruler on the first line of the page before any pointer (a phone)', () => {
    const reading = aids(bookArea())
    reading.attach(document)
    reading.onRelocate(rangeOver(document, 'a', [rect(0, 0, 600, 24)]))
    expect(reading.band.value).not.toBeNull()
  })
})

describe('line focus in a vertical book', () => {
  it('finds the block at the reading line along the horizontal axis', () => {
    const blocks = { a: rect(800, 0, 100, 600), b: rect(500, 0, 100, 600), c: rect(200, 0, 100, 600) }
    for (const [id, box] of Object.entries(blocks)) document.getElementById(id)!.getBoundingClientRect = () => box
    const range = document.createRange()
    range.selectNodeContents(document.body)
    expect(blockAtLine(range, { x: 650, y: 200 }, 'vertical-rl')?.id).toBe('b')
    expect(blockAtLine(range, { x: 0, y: 200 }, 'horizontal-tb')?.id).toBe('a')

    const leftToRight = { a: rect(0, 0, 100, 600), b: rect(300, 0, 100, 600), c: rect(600, 0, 100, 600) }
    for (const [id, box] of Object.entries(leftToRight)) document.getElementById(id)!.getBoundingClientRect = () => box
    expect(blockAtLine(range, { x: 350, y: 200 }, 'vertical-lr')?.id).toBe('b')
  })
})

describe('aids following the voice', () => {
  const overlay = useMediaOverlay()

  beforeEach(() => {
    localStorage.clear()
    apiMock.mockReset()
    apiMock.mockResolvedValue({ ok: false, json: async () => ({}) })
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0)
      return 0
    })
  })

  afterEach(() => overlay.stop())

  function mountComfort(speech?: SpokenText, host: HTMLElement | null = null, contents = () => [{ index: 0, doc: document }]) {
    const renderer = Object.assign(new EventTarget(), {
      setAttribute: () => {},
      removeAttribute: () => {},
      getContents: contents,
    })
    let api!: ReturnType<typeof useReaderComfort>
    const wrapper = mount(
      defineComponent({
        setup() {
          api = useReaderComfort({
            bookSettings: useReaderSettings(40, 'epub'),
            readerState: useReaderState(),
            mediaOverlay: useMediaOverlay(),
            shouldApplyStyles: ref(true),
            isFixedLayout: ref(false),
            containerRef: ref(host),
            foliateView: ref(null),
            getRenderer: () => renderer as unknown as FoliateRenderer,
            mediaActiveClass: ref(null),
            redrawAnnotations: () => {},
            applyLook: () => {},
            reapplyRenderer: () => {},
            goTo: () => undefined,
            speech,
          })
          return () => null
        },
      }),
    )
    return { api, wrapper }
  }

  it('moves line focus with a sentence stepped to while narration is paused', async () => {
    const { api, wrapper } = mountComfort()
    api.updateComfort({ lineFocus: true })
    const mo = Object.assign(new EventTarget(), {
      start: vi.fn<() => void>(),
      pause: vi.fn<() => void>(),
      stop: vi.fn<() => void>(),
      setRate: vi.fn<() => void>(),
      setVolume: vi.fn<() => void>(),
    })
    overlay.start(mo as never, () => undefined, { bookId: 1, bookFileId: 2, title: 'Book', author: null, coverUrl: null } as never)
    api.onChapterLoad(document)
    mo.dispatchEvent(new CustomEvent('highlight', { detail: { text: 'ch.xhtml#w', sectionIndex: 0 } }))
    await nextTick()
    expect(isCurrent(document, 'b')).toBe(true)

    overlay.pause()
    await nextTick()
    mo.dispatchEvent(new CustomEvent('highlight', { detail: { text: 'ch.xhtml#c', sectionIndex: 0 } }))
    await nextTick()
    expect(isCurrent(document, 'c')).toBe(true)
    wrapper.unmount()
  })

  function startOverlay() {
    const mo = Object.assign(new EventTarget(), {
      start: vi.fn<() => void>(),
      pause: vi.fn<() => void>(),
      stop: vi.fn<() => void>(),
      setRate: vi.fn<() => void>(),
      setVolume: vi.fn<() => void>(),
    })
    overlay.start(mo as never, () => undefined, { bookId: 1, bookFileId: 2, title: 'Book', author: null, coverUrl: null } as never)
    return mo
  }

  function chapter(html: string): Document {
    const doc = document.implementation.createHTMLDocument('')
    doc.body.innerHTML = html
    return doc
  }

  it('moves line focus to a sentence stepped to while paused in a chapter still loading, once it loads', async () => {
    const loaded = [{ index: 0, doc: document }]
    const { api, wrapper } = mountComfort(undefined, null, () => loaded)
    api.updateComfort({ lineFocus: true })
    const mo = startOverlay()
    api.onChapterLoad(document)
    mo.dispatchEvent(new CustomEvent('highlight', { detail: { text: 'ch.xhtml#w', sectionIndex: 0 } }))
    await nextTick()
    overlay.pause()
    await nextTick()

    mo.dispatchEvent(new CustomEvent('highlight', { detail: { text: 'ch2.xhtml#n', sectionIndex: 1 } }))
    await nextTick()
    const next = chapter('<p id="first">First</p><p id="n">Next</p>')
    // As the renderer does: the load event comes before the new chapter is among its contents.
    api.onChapterLoad(next, 1)
    loaded.push({ index: 1, doc: next })
    await nextTick()
    expect(isCurrent(next, 'n')).toBe(true)
    wrapper.unmount()
  })

  it('finds the narrated sentence in its own chapter when another loaded chapter uses the same id', async () => {
    const other = chapter('<p id="top">Top</p><p id="b"><span id="w">Elsewhere</span></p>')
    const { api, wrapper } = mountComfort(undefined, null, () => [
      { index: 3, doc: other },
      { index: 0, doc: document },
    ])
    api.updateComfort({ lineFocus: true })
    const mo = startOverlay()
    api.onChapterLoad(other, 3)
    api.onChapterLoad(document, 0)
    mo.dispatchEvent(new CustomEvent('highlight', { detail: { text: 'ch.xhtml#w', sectionIndex: 0 } }))
    await nextTick()
    expect(isCurrent(document, 'b')).toBe(true)
    expect(isCurrent(other, 'b')).toBe(false)
    wrapper.unmount()
  })

  it('follows generated speech block by block, as it follows a narrated book', async () => {
    const spoken = ref<Element | null>(document.getElementById('a'))
    const playing = ref(true)
    const { api, wrapper } = mountComfort({ active: () => true, playing: () => playing.value, element: () => spoken.value })
    api.updateComfort({ lineFocus: true })
    await nextTick()
    api.onChapterLoad(document)
    expect(isCurrent(document, 'a')).toBe(true)

    spoken.value = document.getElementById('c')
    await nextTick()
    expect(isCurrent(document, 'c')).toBe(true)
    wrapper.unmount()
  })

  it('measures the ruler again when the book area is resized or turned', async () => {
    const host = bookArea()
    const spoken = ref<Element | null>(document.getElementById('w'))
    const { api, wrapper } = mountComfort({ active: () => true, playing: () => true, element: () => spoken.value }, host)
    api.updateComfort({ readingRuler: true })
    await nextTick()
    api.onChapterLoad(document)
    api.onRelocate(null)
    const before = api.rulerBand.value!.top

    document.getElementById('w')!.getBoundingClientRect = () => rect(0, 250, 60, 24)
    size.width.value = 700
    await nextTick()
    expect(api.rulerBand.value!.top).not.toBe(before)
    wrapper.unmount()
  })
})

describe('ruler colours', () => {
  it('draws the band edge in the page ink, not the app text colour around the reader', () => {
    const wrapper = mount(ReaderComfortOverlays, {
      props: { band: { top: 10, height: 30, left: 0, width: 500 }, pageBg: '#222222', pageFg: '#e0e0e0', showBackToNarration: false },
    })
    expect(wrapper.get('[data-testid="reading-ruler"]').attributes('style')).toContain('color: rgb(224, 224, 224)')
  })

  function touchScreen(coarse: boolean) {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: coarse && query === '(pointer: coarse)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    }))
  }

  it('offers a handle at the end of the band on a touch screen, and dragging it moves the ruler', async () => {
    touchScreen(true)
    const wrapper = mount(ReaderComfortOverlays, {
      props: { band: { top: 100, height: 40, left: 50, width: 400 }, pageBg: '#ffffff', pageFg: '#000000', showBackToNarration: false },
      attachTo: document.body,
    })
    const handle = wrapper.get('[data-testid="reading-ruler-handle"]')
    expect(handle.attributes('style')).toContain('left: 428px')
    expect(handle.attributes('style')).toContain('top: 98px')
    expect(handle.attributes('aria-label')).toBe('Move the reading ruler')
    await handle.trigger('pointerdown', { clientX: 450, clientY: 120, pointerId: 1 })
    await handle.trigger('pointermove', { clientX: 450, clientY: 300, pointerId: 1 })
    await handle.trigger('pointerup', { clientX: 450, clientY: 300, pointerId: 1 })
    await handle.trigger('pointermove', { clientX: 450, clientY: 400, pointerId: 1 })
    expect(wrapper.emitted('moveRuler')).toEqual([[{ x: 450, y: 300 }]])
    wrapper.unmount()
    vi.unstubAllGlobals()
  })

  it('puts the handle under an upright band in vertical text', () => {
    touchScreen(true)
    const wrapper = mount(ReaderComfortOverlays, {
      props: {
        band: { vertical: true, top: 40, height: 400, left: 300, width: 36 },
        pageBg: '#ffffff',
        pageFg: '#000000',
        showBackToNarration: false,
      },
    })
    const style = wrapper.get('[data-testid="reading-ruler-handle"]').attributes('style') ?? ''
    expect(style).toContain('left: 296px')
    expect(style).toContain('top: 418px')
    wrapper.unmount()
    vi.unstubAllGlobals()
  })

  it('offers no handle where a pointer can follow the line itself', () => {
    touchScreen(false)
    const wrapper = mount(ReaderComfortOverlays, {
      props: { band: { top: 100, height: 40, left: 50, width: 400 }, pageBg: '#ffffff', pageFg: '#000000', showBackToNarration: false },
    })
    expect(wrapper.find('[data-testid="reading-ruler-handle"]').exists()).toBe(false)
    wrapper.unmount()
    vi.unstubAllGlobals()
  })

  it('shades the pages on both sides of an upright band in vertical text, and its column above and below', () => {
    const wrapper = mount(ReaderComfortOverlays, {
      props: {
        band: { vertical: true, top: 40, height: 400, left: 300, width: 36 },
        pageBg: '#ffffff',
        pageFg: '#000000',
        showBackToNarration: false,
      },
    })
    const style = (id: string) => wrapper.get(`[data-testid="${id}"]`).attributes('style') ?? ''
    expect(style('reading-ruler-before')).toContain('width: 300px')
    expect(style('reading-ruler-after')).toContain('left: 336px')
    expect(style('reading-ruler-above')).toContain('height: 40px')
    expect(style('reading-ruler-below')).toContain('top: 440px')
    expect(style('reading-ruler-band')).toContain('width: 36px')
  })
})

describe('ruler veil on a book that keeps its own colours', () => {
  beforeEach(() => {
    localStorage.clear()
    apiMock.mockReset()
    apiMock.mockResolvedValue({ ok: false, json: async () => ({}) })
  })

  it("veils with the chapter's own background when the reader does not colour the page", async () => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0)
      return 0
    })
    const frame = document.createElement('iframe')
    document.body.append(frame)
    const doc = frame.contentDocument!
    doc.body.innerHTML = '<p>One</p>'
    doc.body.style.backgroundColor = '#333333'
    doc.body.style.color = '#333333'
    doc.body.innerHTML = '<h1>Title</h1><p style="color: #eeeeee">One</p>'
    const renderer = Object.assign(new EventTarget(), { setAttribute: () => {}, removeAttribute: () => {}, getContents: () => [{ index: 0, doc }] })
    const pageColoured = ref(false)
    let api!: ReturnType<typeof useReaderComfort>
    const wrapper = mount(
      defineComponent({
        setup() {
          api = useReaderComfort({
            bookSettings: useReaderSettings(41, 'epub'),
            readerState: useReaderState(),
            mediaOverlay: useMediaOverlay(),
            shouldApplyStyles: ref(false),
            pageColoured,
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
    api.onChapterLoad(doc)
    expect(api.veilColour.value).toBe('rgb(51, 51, 51)')
    expect(api.veilInk.value).toBe('rgb(238, 238, 238)')
    pageColoured.value = true
    await nextTick()
    expect(api.veilColour.value).toBe('#ffffff')
    expect(api.veilInk.value).not.toBe('rgb(238, 238, 238)')

    // Loaded while the reader painted the page, then given back to the book: the book's own colour, not the reader's.
    api.onChapterLoad(doc)
    doc.body.style.backgroundColor = '#fafafa'
    pageColoured.value = false
    await nextTick()
    expect(api.veilColour.value).toBe('rgb(250, 250, 250)')
    wrapper.unmount()
    frame.remove()
  })

  it('reads the chapter colours once the frame is shown, as a browser that has no styles for a hidden frame needs', () => {
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => frames.push(callback))
    const frame = document.createElement('iframe')
    document.body.append(frame)
    const doc = frame.contentDocument!
    doc.body.innerHTML = '<p>One</p>'
    doc.body.style.backgroundColor = '#333333'
    const view = doc.defaultView!
    const computed = view.getComputedStyle.bind(view)
    vi.spyOn(view, 'getComputedStyle').mockImplementation((el) =>
      frame.style.display === 'none' ? ({ backgroundColor: '', color: '' } as CSSStyleDeclaration) : computed(el),
    )
    const renderer = Object.assign(new EventTarget(), { setAttribute: () => {}, removeAttribute: () => {}, getContents: () => [{ index: 0, doc }] })
    let api!: ReturnType<typeof useReaderComfort>
    const wrapper = mount(
      defineComponent({
        setup() {
          api = useReaderComfort({
            bookSettings: useReaderSettings(42, 'epub'),
            readerState: useReaderState(),
            mediaOverlay: useMediaOverlay(),
            shouldApplyStyles: ref(false),
            pageColoured: ref(false),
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

    frame.style.display = 'none'
    api.onChapterLoad(doc)
    frame.style.display = 'block'
    for (const callback of frames.splice(0)) callback(0)
    expect(api.veilColour.value).toBe('rgb(51, 51, 51)')
    wrapper.unmount()
    frame.remove()
  })
})

describe('blocks generated speech reads', () => {
  it('finds a target for a spoken block that starts at a section holding its text itself', () => {
    document.body.innerHTML = '<section id="sec">Intro text</section><section id="mixed">Intro<p id="next">Next</p></section>'
    expect(spokenBlockOf(document.getElementById('sec'))?.id).toBe('sec')
    expect(spokenBlockOf(document.getElementById('mixed'))).toBeNull()
    expect(spokenBlockOf(document.getElementById('next')!.firstChild)?.id).toBe('next')
    expect(spokenBlockOf(null)).toBeNull()
  })
})
