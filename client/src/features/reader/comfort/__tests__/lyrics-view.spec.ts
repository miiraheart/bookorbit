import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, nextTick, ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { EPUB_COMFORT_DEFAULTS, EPUB_READER_DEFAULTS } from '@bookorbit/types'
import ReadAlongLyrics from '../components/ReadAlongLyrics.vue'
import ReadAlongLyricsLine from '../components/ReadAlongLyricsLine.vue'
import ReadAlongSettings from '../components/ReadAlongSettings.vue'
import MediaOverlayMiniPlayer from '../../media-overlay/components/MediaOverlayMiniPlayer.vue'
import { useMediaOverlay } from '../../media-overlay/composables/useMediaOverlay'
import type { FoliateMediaOverlay } from '../../epub/composables/useFoliate'
import type { ReaderState } from '../../epub/composables/useReaderState'
import { useReaderDisplayBridge } from '../composables/useReaderDisplayBridge'
import { contrastRatio } from '../lib/contrast'
import { buildLyricsChapter, LYRICS_WORD_CLASS, type LyricsChapter, type NarratedItem } from '../lib/lyrics'

const HREF = 'OPS/ch.xhtml'
const ROW_HEIGHT = 60
const VIEW_HEIGHT = 800

function chapterOf(sentences: number): LyricsChapter {
  const body = Array.from(
    { length: sentences },
    (_, s) => `<span id="s${s}"><span id="s${s}-w0">Line</span> <span id="s${s}-w1">${s}</span>, <span id="s${s}-w2">here</span>.</span> `,
  ).join('')
  const doc = new DOMParser().parseFromString(
    `<html xmlns="http://www.w3.org/1999/xhtml"><body><p>${body}</p></body></html>`,
    'application/xhtml+xml',
  )
  const items: NarratedItem[] = Array.from({ length: sentences }, (_, s) =>
    [0, 1, 2].map((w) => ({ text: `${HREF}#s${s}-w${w}`, sentence: `${HREF}#s${s}` })),
  ).flat()
  return buildLyricsChapter(0, HREF, doc, items)
}

const DARK = { fg: '#e0e0e0', bg: '#222222' }

function mountLyrics(
  chapter: LyricsChapter | null,
  fragment: string | null,
  spacing: { letterSpacing?: number; wordSpacing?: number; maxLineChars?: number } = {},
) {
  return mount(ReadAlongLyrics, {
    attachTo: document.body,
    props: {
      chapter,
      currentFragment: fragment,
      currentSentenceFragment: null,
      position: 'middle',
      fontFamily: null,
      fontSize: 18,
      scale: 1.6,
      lineHeight: 1.5,
      fg: DARK.fg,
      bg: DARK.bg,
      fontFaceCss: '',
      highlightCss: `.${LYRICS_WORD_CLASS} { outline: 1px solid red; }`,
      markWords: true,
      followPaused: false,
      letterSpacing: spacing.letterSpacing ?? null,
      wordSpacing: spacing.wordSpacing ?? null,
      maxLineChars: spacing.maxLineChars ?? null,
    },
  })
}

describe('lyrics view', () => {
  beforeEach(() => {
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(VIEW_HEIGHT)
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(390)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute('data-index') ? ROW_HEIGHT : 0
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('renders a bounded window of a 3000 sentence chapter, always with the line being read', async () => {
    const wrapper = mountLyrics(chapterOf(3000), `${HREF}#s2500-w1`)
    await flushPromises()
    const lines = wrapper.findAll('[data-line-fragment]')
    expect(lines.length).toBeGreaterThan(0)
    expect(lines.length).toBeLessThan(60)
    const current = wrapper.get('[data-testid="lyrics-current"]')
    expect(current.text()).toBe('Line 2500, here.')
    expect(current.attributes('aria-current')).toBe('true')
    wrapper.unmount()
  })

  it('marks the spoken word in the line being read only, and keeps the line through an unknown fragment', async () => {
    const wrapper = mountLyrics(chapterOf(5), `${HREF}#s1-w2`)
    await flushPromises()
    expect(wrapper.findAll(`.${LYRICS_WORD_CLASS}`).map((el) => el.text())).toEqual(['here'])
    await wrapper.setProps({ currentFragment: `${HREF}#s1-w0` })
    expect(wrapper.findAll(`.${LYRICS_WORD_CLASS}`).map((el) => el.text())).toEqual(['Line'])
    await wrapper.setProps({ currentFragment: `${HREF}#not-in-chapter` })
    expect(wrapper.get('[data-testid="lyrics-current"]').text()).toBe('Line 1, here.')
    wrapper.unmount()
  })

  it('marks no word when she lights whole sentences, and still follows the line', async () => {
    const wrapper = mountLyrics(chapterOf(5), `${HREF}#s1-w2`)
    await wrapper.setProps({ markWords: false })
    await flushPromises()
    expect(wrapper.find(`.${LYRICS_WORD_CLASS}`).exists()).toBe(false)
    expect(wrapper.get('[data-testid="lyrics-current"]').text()).toBe('Line 1, here.')
    wrapper.unmount()
  })

  it('keeps the Back to narration pill above the lyrics view in the reader', () => {
    const view = readFileSync(resolve(__dirname, '../../ReaderView.vue'), 'utf8')
    const overlays = readFileSync(resolve(__dirname, '../components/ReaderComfortOverlays.vue'), 'utf8')
    const lyrics = readFileSync(resolve(__dirname, '../components/ReadAlongLyrics.vue'), 'utf8')
    const zOf = (source: string, marker: string) => Number(new RegExp(`z-\\[(\\d+)\\][^"]*"[^>]*${marker}`).exec(source)?.[1])
    expect(zOf(overlays, 'data-testid="back-to-narration"')).toBeGreaterThan(zOf(lyrics, 'data-testid="read-along-lyrics"'))
    const areaTag = /<div class="relative min-h-0 flex-1"[^>]*>/.exec(view)!
    const between = view.slice(areaTag.index, view.indexOf('<ReaderComfortOverlays'))
    const opened = (between.match(/<div\b[^>]*>/g) ?? []).filter((tag) => !tag.endsWith('/>')).length
    expect(opened - (between.match(/<\/div>/g) ?? []).length).toBe(1)
    expect(areaTag[0]).not.toMatch(/\b(z-|isolate|transform|opacity-|translate|will-change|contain-)/)
  })

  it('announces nothing per word: the line being read carries aria-current instead', async () => {
    const wrapper = mountLyrics(chapterOf(3), `${HREF}#s0-w0`)
    await flushPromises()
    expect(wrapper.find('[aria-live]').exists()).toBe(false)
    expect(wrapper.findAll('[aria-current="true"]')).toHaveLength(1)
    wrapper.unmount()
  })

  it('plays from a tapped line, from a tapped word, and shows the reader controls on a tap elsewhere', async () => {
    const wrapper = mountLyrics(chapterOf(5), `${HREF}#s0-w0`)
    await flushPromises()
    await wrapper.get(`[data-line-fragment="${HREF}#s2-w0"]`).trigger('click')
    await wrapper.get(`[data-fragment="${HREF}#s0-w2"]`).trigger('click')
    await wrapper.get('[data-line-fragment] span:not([data-fragment])').trigger('click')
    expect(wrapper.emitted('jump')).toEqual([[`${HREF}#s2-w0`], [`${HREF}#s0-w2`], [`${HREF}#s0-w0`]])
    expect(wrapper.emitted('toggleChrome')).toBeUndefined()
    await wrapper.get('[data-testid="read-along-lyrics"]').trigger('click')
    await wrapper.get('[data-index="3"]').trigger('click')
    await wrapper.get('[data-index="3"] p').trigger('click')
    expect(wrapper.emitted('toggleChrome')).toHaveLength(3)
    expect(wrapper.emitted('jump')).toHaveLength(3)
    wrapper.unmount()
  })

  it('plays from a line chosen with the keyboard', async () => {
    const wrapper = mountLyrics(chapterOf(5), `${HREF}#s0-w0`)
    await flushPromises()
    const line = wrapper.get(`[data-line-fragment="${HREF}#s4-w0"]`)
    expect(line.attributes('tabindex')).toBe('0')
    expect(line.attributes('role')).toBe('button')
    const pageKeys = vi.fn<(event: KeyboardEvent) => void>()
    document.addEventListener('keydown', pageKeys)
    await line.trigger('keydown', { key: 'Enter' })
    await line.trigger('keydown', { key: ' ' })
    await line.trigger('keydown', { key: 'a' })
    document.removeEventListener('keydown', pageKeys)
    expect(wrapper.emitted('jump')).toEqual([[`${HREF}#s4-w0`], [`${HREF}#s4-w0`]])
    expect(pageKeys.mock.calls.map(([event]) => event.key)).toEqual(['a'])
    wrapper.unmount()
  })

  it('keeps what she sees, spoken word included, when a row above a tall sentence grows after measuring', async () => {
    const observers: { callback: ResizeObserverCallback; targets: Element[] }[] = []
    class FakeResizeObserver {
      targets: Element[] = []
      constructor(callback: ResizeObserverCallback) {
        observers.push({ callback, targets: this.targets })
      }
      observe(target: Element) {
        this.targets.push(target)
      }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute('data-index') ? VIEW_HEIGHT * 2 : 0
    })
    const wrapper = mountLyrics(chapterOf(3), `${HREF}#s1-w0`)
    await flushPromises()
    const scroller = wrapper.get('[data-testid="read-along-lyrics"]').element as HTMLElement
    const scrollTo = vi.fn<(options: ScrollToOptions) => void>()
    scroller.scrollTo = scrollTo as unknown as typeof scroller.scrollTo
    scroller.scrollTop = 2100

    const firstRow = wrapper.get('[data-index="0"]').element
    const observer = observers.find((entry) => entry.targets.includes(firstRow))!
    const entry = { target: firstRow, borderBoxSize: [{ blockSize: VIEW_HEIGHT * 2 + 60, inlineSize: 390 }] } as unknown as ResizeObserverEntry
    observer.callback([entry], {} as ResizeObserver)
    await flushPromises()

    expect(scrollTo).toHaveBeenCalled()
    expect(scrollTo.mock.calls.at(-1)![0].top).toBe(2160)
    wrapper.unmount()
    vi.unstubAllGlobals()
  })

  it('keeps a word follow going to the spoken word when a row above remeasures mid scroll', async () => {
    const observers: { callback: ResizeObserverCallback; targets: Element[] }[] = []
    vi.stubGlobal(
      'ResizeObserver',
      class {
        targets: Element[] = []
        constructor(callback: ResizeObserverCallback) {
          observers.push({ callback, targets: this.targets })
        }
        observe(target: Element) {
          this.targets.push(target)
        }
        unobserve() {}
        disconnect() {}
      },
    )
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute('data-index') ? VIEW_HEIGHT * 2 : 0
    })
    const word = (el: Element) => el.classList.contains(LYRICS_WORD_CLASS)
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const top = word(this) ? 1500 : 0
      const height = word(this) ? 40 : VIEW_HEIGHT
      return { x: 0, y: top, top, left: 0, right: 390, bottom: top + height, width: 390, height, toJSON: () => ({}) } as DOMRect
    })
    const wrapper = mountLyrics(chapterOf(3), `${HREF}#s1-w0`)
    try {
      await flushPromises()
      const scroller = wrapper.get('[data-testid="read-along-lyrics"]').element as HTMLElement
      const scrollTo = vi.fn<(options: ScrollToOptions) => void>()
      scroller.scrollTo = scrollTo as unknown as typeof scroller.scrollTo
      await wrapper.setProps({ currentFragment: `${HREF}#s1-w2` })
      await flushPromises()
      const spokenWordTop = scroller.scrollTop + 1500
      const wordFollow = scrollTo.mock.calls.at(-1)![0]
      expect(wordFollow.behavior).toBe('smooth')

      const firstRow = wrapper.get('[data-index="0"]').element
      const observer = observers.find((entry) => entry.targets.includes(firstRow))!
      const entry = { target: firstRow, borderBoxSize: [{ blockSize: VIEW_HEIGHT * 2 + 60, inlineSize: 390 }] } as unknown as ResizeObserverEntry
      observer.callback([entry], {} as ResizeObserver)
      await flushPromises()

      const landing = scrollTo.mock.calls.at(-1)![0]
      expect(landing).toEqual({ top: wordFollow.top! + 60, behavior: 'smooth' })
      expect(spokenWordTop + 60).toBeGreaterThanOrEqual(landing.top! + VIEW_HEIGHT * 0.1)
      expect(spokenWordTop + 60 + 40).toBeLessThanOrEqual(landing.top! + VIEW_HEIGHT * 0.8)
    } finally {
      wrapper.unmount()
      vi.unstubAllGlobals()
    }
  })

  it('follows the spoken word through a sentence taller than the screen', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute('data-index') ? VIEW_HEIGHT * 2 : 0
    })
    const word = (el: Element) => el.classList.contains(LYRICS_WORD_CLASS)
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const top = word(this) ? 1500 : 0
      const height = word(this) ? 40 : VIEW_HEIGHT
      return { x: 0, y: top, top, left: 0, right: 390, bottom: top + height, width: 390, height, toJSON: () => ({}) } as DOMRect
    })
    const wrapper = mountLyrics(chapterOf(3), `${HREF}#s1-w0`)
    await flushPromises()
    const scroller = wrapper.get('[data-testid="read-along-lyrics"]').element as HTMLElement
    const scrollTo = vi.fn<(options: ScrollToOptions) => void>()
    scroller.scrollTo = scrollTo as unknown as typeof scroller.scrollTo
    await wrapper.setProps({ currentFragment: `${HREF}#s1-w2` })
    await flushPromises()
    expect(scrollTo).toHaveBeenCalledTimes(1)
    expect(scrollTo.mock.calls[0]![0].top).toBe(scroller.scrollTop + 1500 - VIEW_HEIGHT * 0.45)

    scrollTo.mockClear()
    await wrapper.setProps({ followPaused: true, currentFragment: `${HREF}#s1-w1` })
    await flushPromises()
    expect(scrollTo).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('keeps the line being read in view on a narrow phone, where real lines are taller than the estimate', async () => {
    const PHONE_VIEW = 844
    const PHONE_ROW = 226
    const lyricsBox = (el: Element) => el.getAttribute('data-testid') === 'read-along-lyrics'
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) {
      return lyricsBox(this) ? PHONE_VIEW : 0
    })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      if (lyricsBox(this)) return PHONE_VIEW
      return this.hasAttribute('data-index') ? PHONE_ROW : 0
    })
    const nativeScrollTo = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTo')
    const offsets = new WeakMap<Element, number>()
    vi.spyOn(Element.prototype, 'scrollTop', 'get').mockImplementation(function (this: Element) {
      return offsets.get(this) ?? 0
    })
    Element.prototype.scrollTo = function (this: Element, options?: ScrollToOptions | number) {
      const top = typeof options === 'object' ? (options.top ?? 0) : 0
      offsets.set(this, Math.max(0, top))
      this.dispatchEvent(new Event('scroll'))
    } as typeof Element.prototype.scrollTo
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly callback: ResizeObserverCallback) {}
        observe(target: HTMLElement) {
          const height = target.offsetHeight
          const box = [{ blockSize: height, inlineSize: 390 }]
          const entry = { target, contentRect: { height, width: 390 }, borderBoxSize: box, contentBoxSize: box }
          setTimeout(() => this.callback([entry as unknown as ResizeObserverEntry], this as unknown as ResizeObserver), 5)
        }
        unobserve() {}
        disconnect() {}
      },
    )

    const wrapper = mountLyrics(chapterOf(200), `${HREF}#s120-w0`)
    try {
      for (let i = 0; i < 20; i++) await new Promise((done) => setTimeout(done, 30))
      await flushPromises()
      const scroller = wrapper.get('[data-testid="read-along-lyrics"]').element as HTMLElement
      const current = wrapper.get('[data-testid="lyrics-current"]').element.closest('[data-index]') as HTMLElement
      const top = Number(/translateY\((-?[\d.]+)px\)/.exec(current.style.transform)![1]) - scroller.scrollTop
      expect(top).toBeGreaterThanOrEqual(0)
      expect(top + PHONE_ROW).toBeLessThanOrEqual(PHONE_VIEW)
      expect(Math.abs(top + PHONE_ROW / 2 - PHONE_VIEW * 0.45)).toBeLessThanOrEqual(2)
    } finally {
      wrapper.unmount()
      vi.unstubAllGlobals()
      if (nativeScrollTo) Object.defineProperty(Element.prototype, 'scrollTo', nativeScrollTo)
      else Reflect.deleteProperty(Element.prototype, 'scrollTo')
    }
  })

  it('stops following when the reader scrolls, and follows again after a tap on a line', async () => {
    const wrapper = mountLyrics(chapterOf(5), `${HREF}#s0-w0`)
    await flushPromises()
    await wrapper.get('[data-testid="read-along-lyrics"]').trigger('wheel')
    expect(wrapper.emitted('update:followPaused')).toEqual([[true]])
    await wrapper.setProps({ followPaused: true })
    await wrapper.get(`[data-line-fragment="${HREF}#s3-w0"]`).trigger('click')
    expect(wrapper.emitted('update:followPaused')).toEqual([[true], [false]])
    wrapper.unmount()
  })

  it('stops following on the scroll keys and on a drag of the scrollbar, not only on a wheel or a swipe', async () => {
    const pageKeys = vi.fn<(event: KeyboardEvent) => void>()
    document.addEventListener('keydown', pageKeys)
    for (const key of ['PageDown', 'ArrowDown', 'End']) {
      const wrapper = mountLyrics(chapterOf(5), `${HREF}#s0-w0`)
      await flushPromises()
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      wrapper.get('[data-testid="read-along-lyrics"]').element.dispatchEvent(event)
      expect({ key, paused: wrapper.emitted('update:followPaused'), scrolls: !event.defaultPrevented }).toEqual({
        key,
        paused: [[true]],
        scrolls: true,
      })
      wrapper.unmount()
    }
    document.removeEventListener('keydown', pageKeys)
    expect(pageKeys).not.toHaveBeenCalled()
    const wrapper = mountLyrics(chapterOf(5), `${HREF}#s0-w0`)
    await flushPromises()
    const scroller = wrapper.get('[data-testid="read-along-lyrics"]')
    await scroller.trigger('pointerdown', { clientX: 200 })
    expect(wrapper.emitted('update:followPaused')).toBeUndefined()
    await scroller.trigger('pointerdown', { clientX: 395 })
    expect(wrapper.emitted('update:followPaused')).toEqual([[true]])
    wrapper.unmount()
  })

  it('takes the scroll keys from the moment it opens, and leaves Space to play and pause', async () => {
    const wrapper = mountLyrics(chapterOf(5), `${HREF}#s0-w0`)
    await flushPromises()
    const scroller = wrapper.get('[data-testid="read-along-lyrics"]').element as HTMLElement
    expect(scroller.getAttribute('tabindex')).toBe('-1')
    expect(scroller.hasAttribute('data-reader-own-keys')).toBe(true)
    expect(scroller.className).toMatch(/focus-visible:ring-2/)
    expect(document.activeElement).toBe(scroller)

    const playPause = vi.fn<(event: KeyboardEvent) => void>()
    window.addEventListener('keydown', playPause)
    scroller.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))
    window.removeEventListener('keydown', playPause)
    expect(playPause).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('names the view it focuses, and leaves focus where she put it while narration was starting', async () => {
    const wrapper = mountLyrics(chapterOf(3), `${HREF}#s0-w0`)
    await flushPromises()
    const scroller = wrapper.get('[data-testid="read-along-lyrics"]')
    expect(scroller.attributes('role')).toBe('region')
    expect(scroller.attributes('aria-label')).toBe('Lyrics')
    wrapper.unmount()

    const button = document.createElement('button')
    document.body.append(button)
    button.focus()
    const later = mountLyrics(chapterOf(3), `${HREF}#s0-w0`)
    await flushPromises()
    expect(document.activeElement).toBe(button)
    later.unmount()
    button.remove()
  })

  it('takes focus when opened from its own button, so the scroll keys reach it at once', async () => {
    const opener = document.createElement('button')
    opener.setAttribute('data-opens-lyrics', '')
    document.body.append(opener)
    opener.focus()
    const wrapper = mountLyrics(chapterOf(3), `${HREF}#s0-w0`)
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('[data-testid="read-along-lyrics"]').element)
    wrapper.unmount()
    opener.remove()
  })

  it('stops following when she drags a scrollbar that lies over the text (a phone or a trackpad)', async () => {
    const wrapper = mountLyrics(chapterOf(5), `${HREF}#s0-w0`)
    await flushPromises()
    const scroller = wrapper.get('[data-testid="read-along-lyrics"]')
    let top = 0
    Object.defineProperty(scroller.element, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = value
      },
    })
    top = 300
    await scroller.trigger('scroll')
    expect(wrapper.emitted('update:followPaused')).toBeUndefined()
    await scroller.trigger('pointerdown', { clientX: 380 })
    top = 600
    await scroller.trigger('scroll')
    expect(wrapper.emitted('update:followPaused')).toEqual([[true]])
    wrapper.unmount()
  })

  it('keeps following while she only holds the pointer on the view and the voice moves it', async () => {
    const wrapper = mountLyrics(chapterOf(20), `${HREF}#s0-w0`)
    await flushPromises()
    const scroller = wrapper.get('[data-testid="read-along-lyrics"]')
    let top = 0
    Object.defineProperty(scroller.element, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = value
      },
    })
    await scroller.trigger('pointerdown', { clientX: 10 })
    await wrapper.setProps({ currentFragment: `${HREF}#s12-w0` })
    await flushPromises()
    await scroller.trigger('scroll')
    expect(wrapper.emitted('update:followPaused')).toBeUndefined()

    top += 400
    await scroller.trigger('scroll')
    expect(wrapper.emitted('update:followPaused')).toEqual([[true]])
    wrapper.unmount()
  })

  it('keeps the letter and word spacing and the line length limit of the page', async () => {
    const wrapper = mountLyrics(chapterOf(3), `${HREF}#s1-w0`, { letterSpacing: 0.05, wordSpacing: 0.2, maxLineChars: 60 })
    await flushPromises()
    const column = wrapper.get('[data-testid="read-along-lyrics"] > div').element as HTMLElement
    expect(column.style.letterSpacing).toBe('0.05em')
    expect(column.style.wordSpacing).toBe('0.2em')
    expect(column.style.maxWidth).toBe('min(60ch, 100%)')
    wrapper.unmount()
  })

  it('bolds word starts in the lyrics when the reader bolds them on the page, and not otherwise', async () => {
    const token = (text: string) => ({ text, fragment: null, id: null, italic: false, bold: false })
    const props = {
      line: { fragment: `${HREF}#s0`, text: 'Wonderful day', tokens: [token('Wonderful day')], wordLevel: false, paragraphStart: true } as never,
      current: true,
      spokenId: null,
      color: '#000000',
    }
    const plain = mount(ReadAlongLyricsLine, { props })
    expect(plain.findAll('b.bo-bionic')).toHaveLength(0)
    const bold = mount(ReadAlongLyricsLine, { props: { ...props, bionic: true } })
    expect(bold.findAll('b.bo-bionic').map((head) => head.text())).toEqual(['Wond', 'd'])
    expect(bold.get('.lyrics-text').text()).toBe('Wonderful day')
  })

  it('leaves code and keyboard text whole in the lyrics, as the page does', async () => {
    const doc = new DOMParser().parseFromString(
      `<html xmlns="http://www.w3.org/1999/xhtml"><body><p><span id="s0"><span id="s0-w0">Type</span> <code id="s0-w1">printf</code> <span id="s0-w2">here</span>.</span></p></body></html>`,
      'application/xhtml+xml',
    )
    const items: NarratedItem[] = [0, 1, 2].map((w) => ({ text: `${HREF}#s0-w${w}`, sentence: `${HREF}#s0` }))
    const chapter = buildLyricsChapter(0, HREF, doc, items)
    const wrapper = mountLyrics(chapter, `${HREF}#s0-w0`)
    try {
      await wrapper.setProps({ bionic: true })
      await flushPromises()
      const heads = wrapper.findAll('b.bo-bionic').map((head) => head.text())
      expect(heads).toContain('Ty')
      expect(heads.join('')).not.toContain('pr')
      expect(wrapper.text()).toContain('printf')
    } finally {
      wrapper.unmount()
    }
  })

  it('passes bold word starts from the lyrics view down to every line, word by word lines too', async () => {
    const plain = mountLyrics(chapterOf(3), `${HREF}#s1-w0`)
    await flushPromises()
    expect(plain.findAll('b.bo-bionic')).toHaveLength(0)
    plain.unmount()

    const bold = mountLyrics(chapterOf(3), `${HREF}#s1-w0`)
    try {
      await bold.setProps({ bionic: true })
      await flushPromises()
      expect(bold.findAll('b.bo-bionic').length).toBeGreaterThan(0)
      const spoken = bold.find(`.${LYRICS_WORD_CLASS}`)
      expect(spoken.text()).toBe('Line')
      expect(spoken.find('b.bo-bionic').exists()).toBe(true)
    } finally {
      bold.unmount()
    }
  })

  it('keeps Arabic-script words joined: they never take the letter spacing of the page', () => {
    const token = (text: string) => ({ text, fragment: null, id: null, italic: false, bold: false })
    const wrapper = mount(ReadAlongLyricsLine, {
      props: {
        line: { fragment: `${HREF}#s0`, text: 'Word نص', tokens: [token('Word '), token('نص')], wordLevel: false, paragraphStart: true } as never,
        current: true,
        spokenId: null,
        color: '#000000',
      },
    })
    const [latin, arabic] = wrapper.findAll('.lyrics-text > span').map((span) => span.find('[style*="letter-spacing"]').exists())
    expect(latin).toBe(false)
    expect(arabic).toBe(true)
  })

  it('keeps the Latin words of a token that mixes scripts spaced, unspacing only the joined ones', () => {
    const wrapper = mount(ReadAlongLyricsLine, {
      props: {
        line: {
          fragment: `${HREF}#s0`,
          text: 'Hello مرحبا world',
          tokens: [{ text: 'Hello مرحبا world', fragment: null, id: null, italic: false, bold: false }],
          wordLevel: false,
          paragraphStart: true,
        } as never,
        current: true,
        spokenId: null,
        color: '#000000',
      },
    })
    const runs = wrapper.findAll('.lyrics-text > span > span').map((span) => [span.text(), (span.element as HTMLElement).style.letterSpacing])
    expect(runs).toEqual([
      ['Hello', ''],
      ['مرحبا', 'normal'],
      ['world', ''],
    ])
    expect(wrapper.get('.lyrics-text').text()).toBe('Hello مرحبا world')
  })

  it('uses the page colours of the reader, dark included, with readable lines around the one being read', async () => {
    const wrapper = mountLyrics(chapterOf(3), `${HREF}#s1-w0`)
    await flushPromises()
    const root = wrapper.get('[data-testid="read-along-lyrics"]').element as HTMLElement
    expect(root.style.background).toBe('rgb(34, 34, 34)')
    expect(root.style.color).toBe('rgb(224, 224, 224)')
    const other = wrapper.get(`[data-line-fragment="${HREF}#s0-w0"]`).element.closest('p') as HTMLElement
    const [r, g, b] = other.style.color.match(/\d+/g)!.map(Number)
    const hex = `#${[r, g, b].map((v) => v!.toString(16).padStart(2, '0')).join('')}`
    expect(contrastRatio(hex, DARK.bg)).toBeGreaterThanOrEqual(3)
    expect(document.head.querySelector('[data-read-along-lyrics]')?.textContent).toContain(`.${LYRICS_WORD_CLASS}`)
    wrapper.unmount()
    expect(document.head.querySelector('[data-read-along-lyrics]')).toBeNull()
  })

  it('shows a loading state, then an empty state for a chapter with no text', async () => {
    const wrapper = mountLyrics(null, null)
    expect(wrapper.find('[data-line-fragment]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('No text to show')
    await wrapper.setProps({ chapter: { sectionIndex: 0, lines: [], lineOf: new Map() } })
    await nextTick()
    expect(wrapper.text()).toContain('No text to show for this part')
    wrapper.unmount()
  })
})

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

describe('lyrics controls on a fixed layout book', () => {
  const overlay = useMediaOverlay()
  let unregister: (() => void) | null = null

  afterEach(() => {
    overlay.stop()
    unregister?.()
  })

  function register(fixedLayout: boolean) {
    unregister = useReaderDisplayBridge().register({
      state: computed(() => ({ ...EPUB_READER_DEFAULTS }) as unknown as ReaderState),
      comfort: computed(() => ({ ...EPUB_COMFORT_DEFAULTS, readAlongLyrics: true })),
      isFixedLayout: ref(fixedLayout),
      updateLook: vi.fn<() => void>(),
      updateComfort: vi.fn<() => void>(),
      applyPreset: vi.fn<() => void>(),
    })
  }

  it.each([
    [true, false],
    [false, true],
  ])('fixed layout %s: lyrics, follow and scrolled view controls shown %s', (fixedLayout, shown) => {
    register(fixedLayout)
    overlay.start(fakeOverlay(), () => undefined, { bookId: 1, bookFileId: 2, title: 'Book', author: null, coverUrl: null } as never)
    const player = mount(MediaOverlayMiniPlayer, { attachTo: document.body })
    expect(player.find('[data-testid="mini-player-lyrics"]').exists()).toBe(shown)
    const settings = mount(ReadAlongSettings, { props: { comfort: { ...EPUB_COMFORT_DEFAULTS, readAlongLyrics: true } } })
    expect(settings.text().includes('Lyrics mode')).toBe(shown)
    expect(settings.text().includes('Lyrics size')).toBe(shown)
    expect(settings.text().includes('Keep the narrated line')).toBe(shown)
    expect(settings.text().includes('Use scrolled view while reading along')).toBe(shown)
    player.unmount()
    settings.unmount()
  })
})
