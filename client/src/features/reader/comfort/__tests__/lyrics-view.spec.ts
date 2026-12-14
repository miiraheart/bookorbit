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
    for (const key of ['PageDown', 'ArrowDown', 'End', ' ']) {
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

  it('keeps the letter and word spacing and the line length limit of the page', async () => {
    const wrapper = mountLyrics(chapterOf(3), `${HREF}#s1-w0`, { letterSpacing: 0.05, wordSpacing: 0.2, maxLineChars: 60 })
    await flushPromises()
    const column = wrapper.get('[data-testid="read-along-lyrics"] > div').element as HTMLElement
    expect(column.style.letterSpacing).toBe('0.05em')
    expect(column.style.wordSpacing).toBe('0.2em')
    expect(column.style.maxWidth).toBe('min(60ch, 100%)')
    wrapper.unmount()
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
    const [latin, arabic] = wrapper.findAll('.lyrics-text > span').map((span) => (span.element as HTMLElement).style.letterSpacing)
    expect(latin).toBe('')
    expect(arabic).toBe('normal')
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
