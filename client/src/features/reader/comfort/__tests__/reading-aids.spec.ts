import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { EPUB_COMFORT_DEFAULTS, type EpubComfortSettings } from '@bookorbit/types'

const apiMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<unknown>>())
vi.mock('@/lib/api', () => ({ api: apiMock, getValidToken: vi.fn<() => Promise<string | null>>(async () => 'token') }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn<() => void>() } }))
vi.mock('@/features/auth/composables/useAuth', () => ({ useAuth: () => ({ user: ref({ id: 1, settings: { syncReaderPreferences: true } }) }) }))

import { useReaderSettings } from '../../shared/composables/useReaderSettings'
import { useReaderState } from '../../epub/composables/useReaderState'
import { useMediaOverlay } from '../../media-overlay/composables/useMediaOverlay'
import type { FoliateRenderer } from '../../epub/composables/useFoliate'
import { useReaderComfort } from '../composables/useReaderComfort'
import { useReadingAids } from '../composables/useReadingAids'
import { applyComfortStyle, comfortCss, focusBlockOf, LINE_FOCUS_CURRENT_CLASS, setLineFocus } from '../lib/comfort-css'
import { markDivBlocks } from '../../epub/lib/text-blocks'
import { inlineSizeForLine, measureLineWidth } from '../lib/line-length'

const page = { fg: '#000000', bg: '#ffffff', link: '#0066cc' }
const opacity = (id: string) => getComputedStyle(document.getElementById(id)!).opacity

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect
}

function withLineFocus(markup: string) {
  document.head.innerHTML = ''
  document.body.className = ''
  document.body.innerHTML = markup
  applyComfortStyle(document, comfortCss({ comfort: { ...EPUB_COMFORT_DEFAULTS, lineFocus: true }, activeClass: 'x', themeHighlight: null, page }))
}

describe('line focus', () => {
  it('dims nothing while no block is current, so the whole page can never go grey', () => {
    withLineFocus('<p id="a">One</p><p id="b">Two</p>')
    expect(opacity('a')).toBe('1')
    expect(opacity('b')).toBe('1')
  })

  it('keeps the current paragraph and the list item around it bright and dims the rest', () => {
    withLineFocus('<ul><li id="item"><p id="a">One</p></li><li id="other"><p id="b">Two</p></li></ul><p id="c">Three</p>')
    setLineFocus(document, document.getElementById('a'))
    expect(opacity('a')).toBe('1')
    expect(opacity('item')).toBe('1')
    expect(opacity('other')).toBe('0.3')
    expect(opacity('c')).toBe('0.3')
    setLineFocus(document, null)
    expect(opacity('c')).toBe('1')
  })

  it('dims a block inside a dimmed one only once, so a quote or a list never fades to near nothing', () => {
    withLineFocus(
      '<blockquote id="q"><p id="qa">One</p><p id="qb">Two</p></blockquote><ul id="list"><li id="li"><p id="lp">Three</p></li></ul><p id="c">Four</p>',
    )
    setLineFocus(document, document.getElementById('c'))
    expect(opacity('q')).toBe('0.3')
    expect(opacity('qa')).toBe('1')
    expect(opacity('li')).toBe('0.3')
    expect(opacity('lp')).toBe('1')

    setLineFocus(document, document.getElementById('qa'))
    expect(opacity('q')).toBe('1')
    expect(opacity('qb')).toBe('0.3')
    expect(opacity('li')).toBe('0.3')
    expect(opacity('lp')).toBe('1')
  })

  it('finds paragraphs a book sets as plain divs', () => {
    withLineFocus('<div id="chapter"><div id="a"><span id="word">One</span></div><div id="b">Two</div></div>')
    markDivBlocks(document)
    expect(focusBlockOf(document.getElementById('word'))?.id).toBe('a')
    expect(document.getElementById('chapter')!.hasAttribute('data-bo-focus-block')).toBe(false)
    setLineFocus(document, focusBlockOf(document.getElementById('word')))
    expect(opacity('b')).toBe('0.3')
  })

  it('leaves the page untouched when the next spoken word is in the same paragraph', () => {
    withLineFocus('<ul><li id="item"><p id="a">One two</p></li></ul><p id="b">Three</p>')
    setLineFocus(document, document.getElementById('a'))
    const observer = new MutationObserver(() => {})
    observer.observe(document.body, { attributes: true, subtree: true, attributeFilter: ['class'] })
    setLineFocus(document, document.getElementById('a'))
    expect(observer.takeRecords()).toEqual([])
    setLineFocus(document, document.getElementById('b'))
    expect(observer.takeRecords().length).toBeGreaterThan(0)
    observer.disconnect()
    expect(opacity('item')).toBe('0.3')
  })

  it('fades only when the reader allows motion', () => {
    const css = comfortCss({ comfort: { ...EPUB_COMFORT_DEFAULTS, lineFocus: true }, activeClass: 'x', themeHighlight: null, page })
    expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{[^}]*transition: opacity/)
    expect(css.replace(/@media[^{]*\{[^}]*\}[^}]*\}/g, '')).not.toContain('transition')
  })
})

describe('reading aids', () => {
  let comfort: EpubComfortSettings
  let narrated: Element | null
  let narrating: boolean

  function aids(host: HTMLElement | null = null, scrolled = false) {
    return useReadingAids({
      comfort: () => comfort,
      css: () => comfortCss({ comfort, activeClass: 'x', themeHighlight: null, page }),
      docs: () => [document],
      host: () => host,
      allowsBionic: () => true,
      narrating: () => narrating,
      narrated: () => narrated,
      scrolled: () => scrolled,
    })
  }

  beforeEach(() => {
    comfort = { ...EPUB_COMFORT_DEFAULTS, lineFocus: true }
    narrated = null
    narrating = false
    document.head.innerHTML = ''
    document.body.className = ''
    document.body.innerHTML = '<p id="a">One</p><p id="b"><span id="w">Two</span></p><p id="c">Three</p>'
  })

  it('focuses a block as soon as line focus is switched on, with no pointer (a phone)', () => {
    comfort = { ...EPUB_COMFORT_DEFAULTS }
    const reading = aids()
    reading.attach(document)
    comfort = { ...EPUB_COMFORT_DEFAULTS, lineFocus: true }
    reading.refresh()
    expect(document.getElementsByClassName(LINE_FOCUS_CURRENT_CLASS)).toHaveLength(1)
    expect(opacity('a')).toBe('1')
  })

  it('focuses the narrated paragraph of a chapter that loads during narration', () => {
    narrating = true
    narrated = document.getElementById('w')
    aids().attach(document)
    expect(document.getElementById('b')!.classList.contains(LINE_FOCUS_CURRENT_CLASS)).toBe(true)
    expect(opacity('a')).toBe('0.3')
  })

  it('finds the narrated paragraph again after a relocation when the old sentence is gone', () => {
    narrating = true
    const reading = aids()
    reading.attach(document)
    reading.onSentence(document.getElementById('a'))
    document.getElementById('a')!.remove()
    narrated = document.getElementById('w')
    reading.onRelocate(null)
    expect(document.getElementById('b')!.classList.contains(LINE_FOCUS_CURRENT_CLASS)).toBe(true)
  })

  it('follows the paragraph at the reading line while scrolling', () => {
    const host = document.createElement('div')
    Object.defineProperty(host, 'clientHeight', { value: 600 })
    host.getBoundingClientRect = () => rect(0, 0, 800, 600)
    const tops: Record<string, number> = { a: -400, b: 100, c: 400 }
    for (const [id, top] of Object.entries(tops)) document.getElementById(id)!.getBoundingClientRect = () => rect(0, top, 600, 150)
    const frame = document.createElement('iframe')
    frame.getBoundingClientRect = () => rect(0, 0, 800, 2000)
    vi.spyOn(document.defaultView!, 'frameElement', 'get').mockReturnValue(frame)
    const reading = aids(host, true)
    reading.attach(document)
    const range = document.createRange()
    range.selectNodeContents(document.body)
    reading.onRelocate(range)
    expect(document.getElementById('b')!.classList.contains(LINE_FOCUS_CURRENT_CLASS)).toBe(true)
    vi.restoreAllMocks()
  })

  describe('ruler', () => {
    let host: HTMLElement

    beforeEach(() => {
      comfort = { ...EPUB_COMFORT_DEFAULTS, readingRuler: true }
      host = document.createElement('div')
      Object.defineProperty(host, 'clientHeight', { value: 600 })
      Object.defineProperty(host, 'clientWidth', { value: 1000 })
      host.getBoundingClientRect = () => rect(0, 56, 1000, 600)
      const frame = document.createElement('iframe')
      frame.getBoundingClientRect = () => rect(20, 66, 960, 580)
      vi.spyOn(document.defaultView!, 'frameElement', 'get').mockReturnValue(frame)
    })

    afterEach(() => vi.restoreAllMocks())

    function pointAt(id: string, x: number, y: number) {
      document.getElementById(id)!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: x, clientY: y }))
    }

    it('sits on the pointer line in the book area coordinates, whatever sits above the book area', () => {
      const reading = aids(host)
      reading.attach(document)
      pointAt('a', 100, 200)
      const band = reading.band.value!
      expect(band.top + band.height / 2).toBe(10 + 200)
    })

    it('stands upright on the pointer line in vertical text, as tall as the column the line is in', () => {
      document.body.style.writingMode = 'vertical-rl'
      document.getElementById('b')!.getClientRects = () => [rect(100, 20, 300, 500)] as unknown as DOMRectList
      const reading = aids(host)
      reading.attach(document)
      pointAt('w', 250, 200)
      const band = reading.band.value!
      document.body.style.writingMode = ''
      expect(band).toMatchObject({ vertical: true, top: 10 + 20, height: 500 })
      expect(band.left + band.width / 2).toBe(20 + 250)
    })

    it('lights only the column the line is in on a two page spread', () => {
      document.getElementById('b')!.getClientRects = () => [rect(0, 400, 440, 160), rect(500, 0, 440, 300)] as unknown as DOMRectList
      const reading = aids(host)
      reading.attach(document)
      pointAt('w', 600, 100)
      expect(reading.band.value).toMatchObject({ left: 20 + 500, width: 440 })
    })

    it('finds the column for a pointer over a chapter in its own frame (another realm)', () => {
      vi.restoreAllMocks()
      const frame = document.createElement('iframe')
      document.body.append(frame)
      frame.getBoundingClientRect = () => rect(20, 66, 960, 580)
      const chapter = frame.contentDocument!
      chapter.body.innerHTML = '<p id="b"><span id="w">Two</span></p>'
      const word = chapter.getElementById('w')!
      expect(word instanceof Element).toBe(false)
      chapter.getElementById('b')!.getClientRects = () => [rect(0, 400, 440, 160), rect(500, 0, 440, 300)] as unknown as DOMRectList
      const reading = useReadingAids({
        comfort: () => comfort,
        css: () => '',
        docs: () => [chapter],
        host: () => host,
        allowsBionic: () => true,
        narrating: () => false,
        narrated: () => null,
        scrolled: () => false,
      })
      reading.attach(chapter)
      const PointerCtor = (chapter.defaultView as unknown as { PointerEvent?: typeof PointerEvent }).PointerEvent ?? PointerEvent
      word.dispatchEvent(new PointerCtor('pointermove', { bubbles: true, clientX: 600, clientY: 100 }))
      expect(reading.band.value).toMatchObject({ left: 20 + 500, width: 440 })
      frame.remove()
    })

    it('veils nothing when the line is off screen', () => {
      narrating = true
      const reading = aids(host)
      reading.attach(document)
      const sentence = document.getElementById('w')!
      sentence.getBoundingClientRect = () => rect(0, 2000, 100, 24)
      reading.onSentence(sentence)
      expect(reading.band.value).toBeNull()
    })

    it('stands upright on the narrated sentence in vertical text', () => {
      narrating = true
      document.body.style.writingMode = 'vertical-rl'
      document.getElementById('b')!.getClientRects = () => [rect(100, 20, 300, 500)] as unknown as DOMRectList
      const reading = aids(host)
      reading.attach(document)
      const sentence = document.getElementById('w')!
      sentence.getBoundingClientRect = () => rect(240, 100, 20, 200)
      reading.onSentence(sentence)
      const band = reading.band.value!
      document.body.style.writingMode = ''
      expect(band).toMatchObject({ vertical: true, top: 10 + 20, height: 500 })
      expect(band.left + band.width / 2).toBe(20 + 250)
    })

    it('veils nothing when the line is on a page above or below the view in vertical text', () => {
      narrating = true
      document.body.style.writingMode = 'vertical-rl'
      document.getElementById('b')!.getClientRects = () => [rect(100, 1800, 300, 500)] as unknown as DOMRectList
      const reading = aids(host)
      reading.attach(document)
      const sentence = document.getElementById('w')!
      sentence.getBoundingClientRect = () => rect(240, 1900, 20, 200)
      reading.onSentence(sentence)
      document.body.style.writingMode = ''
      expect(reading.band.value).toBeNull()
    })

    it('takes the part of a paragraph on the page shown, not the part on the page before, in vertical text', () => {
      document.body.style.writingMode = 'vertical-rl'
      document.getElementById('b')!.getClientRects = () => [rect(100, -600, 300, 500), rect(100, 20, 300, 500)] as unknown as DOMRectList
      const reading = aids(host)
      reading.attach(document)
      pointAt('w', 250, 600)
      const band = reading.band.value!
      document.body.style.writingMode = ''
      expect(band).toMatchObject({ vertical: true, top: 10 + 20, height: 500 })
    })

    it('veils nothing for a narrated sentence outside any paragraph on a page below the view in vertical text', () => {
      narrating = true
      document.body.style.writingMode = 'vertical-rl'
      document.body.insertAdjacentHTML('beforeend', '<span id="loose">Loose</span>')
      const reading = aids(host)
      reading.attach(document)
      const sentence = document.getElementById('loose')!
      sentence.getBoundingClientRect = () => rect(240, 1900, 20, 200)
      reading.onSentence(sentence)
      expect(reading.band.value).toBeNull()
      sentence.getBoundingClientRect = () => rect(240, 100, 20, 200)
      reading.onSentence(sentence)
      document.body.style.writingMode = ''
      expect(reading.band.value).toMatchObject({ vertical: true, top: 0, height: 600 })
    })

    it('stands on the part of a narrated sentence on the page shown when it runs over a page turn in vertical text', () => {
      narrating = true
      document.body.style.writingMode = 'vertical-rl'
      document.getElementById('b')!.getClientRects = () => [rect(100, -600, 300, 500), rect(100, 20, 300, 500)] as unknown as DOMRectList
      const reading = aids(host)
      reading.attach(document)
      const sentence = document.getElementById('w')!
      sentence.getClientRects = () => [rect(240, -300, 20, 200), rect(200, 20, 20, 150)] as unknown as DOMRectList
      sentence.getBoundingClientRect = () => rect(200, -300, 60, 470)
      reading.onSentence(sentence)
      const band = reading.band.value
      document.body.style.writingMode = ''
      expect(band).toMatchObject({ vertical: true, top: 10 + 20, height: 500 })
      expect(band!.left + band!.width / 2).toBe(20 + 210)
    })

    describe('on the page shown, not in the margins around it', () => {
      const rectsOf = new Map<Node, DOMRect>()
      beforeEach(() => {
        rectsOf.clear()
        Object.defineProperty(Range.prototype, 'getClientRects', {
          configurable: true,
          value(this: Range) {
            return [...rectsOf].filter(([node]) => this.intersectsNode(node)).map(([, box]) => box)
          },
        })
      })
      afterEach(() => {
        delete (Range.prototype as { getClientRects?: unknown }).getClientRects
        document.body.style.writingMode = ''
      })

      function pageFrom(node: Node) {
        const page = document.createRange()
        page.setStart(node, 0)
        page.setEnd(document.body, document.body.childNodes.length)
        return page
      }

      it('takes the part of a sentence over a page turn that is on the page, not the line end in the margin above, in vertical text', () => {
        narrating = true
        document.body.style.writingMode = 'vertical-rl'
        const sentence = document.getElementById('w')!
        const tail = sentence.firstChild!
        const start = sentence.appendChild(document.createTextNode('start'))
        rectsOf.set(tail, rect(60, -10, 20, 15))
        rectsOf.set(start, rect(900, 40, 20, 150))
        sentence.getClientRects = () => [rect(60, -10, 20, 15), rect(900, 40, 20, 150)] as unknown as DOMRectList
        sentence.getBoundingClientRect = () => rect(60, -10, 860, 200)
        document.getElementById('b')!.getClientRects = () => [rect(40, -700, 300, 715), rect(880, 30, 300, 560)] as unknown as DOMRectList
        narrated = sentence
        const reading = aids(host)
        reading.attach(document)
        reading.onSentence(sentence)
        reading.onRelocate(pageFrom(start))
        const band = reading.band.value
        expect(band).toMatchObject({ vertical: true, top: 10 + 30, height: 560 })
        expect(band!.left + band!.width / 2).toBe(20 + 910)
      })

      it('veils nothing for a narrated span on the page before, even with its line end in the margin, in vertical text', () => {
        narrating = true
        document.body.style.writingMode = 'vertical-rl'
        document.body.insertAdjacentHTML('beforeend', '<span id="loose">Loose</span><p id="next">Next</p>')
        const loose = document.getElementById('loose')!
        rectsOf.set(loose.firstChild!, rect(240, -30, 20, 35))
        rectsOf.set(document.getElementById('next')!.firstChild!, rect(500, 20, 20, 500))
        loose.getClientRects = () => [rect(240, -30, 20, 35)] as unknown as DOMRectList
        loose.getBoundingClientRect = () => rect(240, -30, 20, 35)
        narrated = loose
        const reading = aids(host)
        reading.attach(document)
        reading.onSentence(loose)
        reading.onRelocate(pageFrom(document.getElementById('next')!.firstChild!))
        expect(reading.band.value).toBeNull()
      })

      it('keeps the parts of a sentence over a page turn on the page once bold word starts replace its text nodes', () => {
        narrating = true
        document.body.style.writingMode = 'vertical-rl'
        const sentence = document.getElementById('w')!
        const tail = sentence.firstChild!
        const start = sentence.appendChild(document.createTextNode('start'))
        rectsOf.set(tail, rect(60, -10, 20, 15))
        rectsOf.set(start, rect(900, 40, 20, 150))
        sentence.getClientRects = () => [rect(60, -10, 20, 15), rect(900, 40, 20, 150)] as unknown as DOMRectList
        document.getElementById('b')!.getClientRects = () => [rect(40, -700, 300, 715), rect(880, 30, 300, 560)] as unknown as DOMRectList
        narrated = sentence
        const reading = aids(host)
        reading.attach(document)
        reading.onSentence(sentence)
        reading.onRelocate(pageFrom(start))
        start.replaceWith(document.createTextNode('start'))
        reading.measure()
        expect(reading.band.value!.left + reading.band.value!.width / 2).toBe(20 + 910)
      })

      it('keeps a sentence moved down its column by a reflow after the page was shown, in horizontal text', () => {
        narrating = true
        const sentence = document.getElementById('w')!
        rectsOf.set(document.getElementById('a')!.firstChild!, rect(40, 20, 400, 20))
        sentence.getClientRects = () => [rect(40, 300, 200, 20)] as unknown as DOMRectList
        narrated = sentence
        const page = document.createRange()
        page.setStart(document.getElementById('a')!.firstChild!, 0)
        page.setEnd(document.getElementById('a')!.firstChild!, 3)
        const reading = aids(host)
        reading.attach(document)
        reading.onSentence(sentence)
        reading.onRelocate(page)
        expect(reading.band.value).not.toBeNull()
      })

      it('counts everything in the book area as on screen in scrolled flow, margins included', () => {
        narrating = true
        const sentence = document.getElementById('w')!
        const start = sentence.appendChild(document.createTextNode('start'))
        rectsOf.set(start, rect(40, 200, 400, 20))
        sentence.getClientRects = () => [rect(40, -5, 400, 20), rect(40, 200, 400, 20)] as unknown as DOMRectList
        narrated = sentence
        const reading = aids(host, true)
        reading.attach(document)
        reading.onSentence(sentence)
        reading.onRelocate(pageFrom(start))
        const band = reading.band.value!
        expect(band.top).toBe(10 - 5)
      })

      it('stays in the column a sentence starts in when it runs over the fold of a two page spread', () => {
        narrating = true
        const sentence = document.getElementById('w')!
        rectsOf.set(document.getElementById('a')!.firstChild!, rect(40, 0, 440, 380))
        rectsOf.set(sentence.firstChild!, rect(500, 0, 440, 300))
        sentence.getClientRects = () => [rect(300, 540, 140, 20), rect(500, 0, 200, 20)] as unknown as DOMRectList
        document.getElementById('b')!.getClientRects = () => [rect(40, 400, 440, 160), rect(500, 0, 440, 300)] as unknown as DOMRectList
        narrated = sentence
        const reading = aids(host)
        reading.attach(document)
        reading.onSentence(sentence)
        reading.onRelocate(pageFrom(document.getElementById('a')!.firstChild!))
        const band = reading.band.value!
        expect(band).toMatchObject({ left: 20 + 40, width: 440 })
        expect(band.top + band.height / 2).toBe(10 + 550)
        expect(band.height).toBeLessThan(100)
      })

      it('stays on the upper of two stacked pages when a sentence runs onto the lower one, in vertical text', () => {
        narrating = true
        document.body.style.writingMode = 'vertical-rl'
        const sentence = document.getElementById('w')!
        rectsOf.set(document.getElementById('a')!.firstChild!, rect(500, 0, 400, 280))
        rectsOf.set(sentence.firstChild!, rect(700, 300, 200, 270))
        sentence.getClientRects = () => [rect(60, 180, 20, 100), rect(880, 300, 20, 150)] as unknown as DOMRectList
        document.getElementById('b')!.getClientRects = () => [rect(40, 0, 300, 280), rect(700, 300, 200, 270)] as unknown as DOMRectList
        narrated = sentence
        const reading = aids(host)
        reading.attach(document)
        reading.onSentence(sentence)
        reading.onRelocate(pageFrom(document.getElementById('a')!.firstChild!))
        const band = reading.band.value!
        expect(band).toMatchObject({ vertical: true, top: 10, height: 280 })
        expect(band.left + band.width / 2).toBe(20 + 70)
        expect(band.width).toBeLessThan(100)
      })

      it('stays in the column a sentence starts in over the fold of a spread, in sideways text', () => {
        narrating = true
        document.body.style.writingMode = 'sideways-rl'
        const sentence = document.getElementById('w')!
        rectsOf.set(document.getElementById('a')!.firstChild!, rect(40, 20, 440, 500))
        rectsOf.set(sentence.firstChild!, rect(500, 20, 440, 500))
        sentence.getClientRects = () => [rect(60, 100, 20, 420), rect(900, 20, 20, 200)] as unknown as DOMRectList
        document.getElementById('b')!.getClientRects = () => [rect(40, 20, 440, 500), rect(500, 20, 440, 500)] as unknown as DOMRectList
        narrated = sentence
        const reading = aids(host)
        reading.attach(document)
        reading.onSentence(sentence)
        reading.onRelocate(pageFrom(document.getElementById('a')!.firstChild!))
        const band = reading.band.value!
        expect(band.vertical).toBe(true)
        expect(band.left + band.width / 2).toBe(20 + 70)
        expect(band.width).toBeLessThan(100)
      })

      it('stands on the page shown before the first relocate, not on the line end in the margin of the page before, in right to left order', () => {
        narrating = true
        const sentence = document.getElementById('w')!
        sentence.getClientRects = () => [rect(960, 540, 15, 20), rect(500, 0, 440, 20)] as unknown as DOMRectList
        document.getElementById('b')!.getClientRects = () => [rect(960, 400, 440, 160), rect(500, 0, 440, 300)] as unknown as DOMRectList
        narrated = sentence
        const reading = aids(host)
        reading.attach(document)
        reading.onSentence(sentence)
        expect(reading.band.value).toMatchObject({ left: 20 + 500, width: 440 })
      })

      it('leaves out the part on the page beside the view in sideways text, whose pages turn across', () => {
        narrating = true
        document.body.style.writingMode = 'sideways-rl'
        const sentence = document.getElementById('w')!
        rectsOf.set(sentence.firstChild!, rect(40, 20, 860, 500))
        sentence.getClientRects = () => [rect(60, 20, 20, 400), rect(1500, 20, 20, 300)] as unknown as DOMRectList
        document.getElementById('b')!.getClientRects = () => [rect(40, 20, 1500, 500)] as unknown as DOMRectList
        narrated = sentence
        const reading = aids(host)
        reading.attach(document)
        reading.onSentence(sentence)
        reading.onRelocate(pageFrom(sentence.firstChild!))
        const band = reading.band.value!
        expect(band.vertical).toBe(true)
        expect(band.left + band.width / 2).toBe(20 + 70)
        expect(band.width).toBeLessThan(100)
      })

      it('veils nothing for a narrated span on the next page in horizontal text', () => {
        narrating = true
        document.body.insertAdjacentHTML('beforeend', '<span id="loose">Loose</span>')
        const loose = document.getElementById('loose')!
        rectsOf.set(loose.firstChild!, rect(1200, 300, 80, 20))
        rectsOf.set(document.getElementById('a')!.firstChild!, rect(40, 20, 400, 20))
        rectsOf.set(document.getElementById('c')!.firstChild!, rect(40, 500, 400, 20))
        loose.getClientRects = () => [rect(1200, 300, 80, 20)] as unknown as DOMRectList
        loose.getBoundingClientRect = () => rect(1200, 300, 80, 20)
        narrated = loose
        const page = document.createRange()
        page.setStart(document.getElementById('a')!.firstChild!, 0)
        page.setEnd(document.getElementById('c')!.firstChild!, 5)
        const reading = aids(host)
        reading.attach(document)
        reading.onSentence(loose)
        reading.onRelocate(page)
        expect(reading.band.value).toBeNull()
      })
    })

    it('stands upright in sideways text too', () => {
      document.body.style.writingMode = 'sideways-rl'
      document.getElementById('b')!.getClientRects = () => [rect(100, 20, 300, 500)] as unknown as DOMRectList
      const reading = aids(host)
      reading.attach(document)
      pointAt('w', 250, 200)
      const band = reading.band.value
      document.body.style.writingMode = ''
      expect(band?.vertical).toBe(true)
    })
  })
})

describe('line length', () => {
  /** The text column paginator.js lays out for a given `max-inline-size` (its `beforeRender`). */
  function paginatedText(size: number, hostWidth: number, columns: number, gap: number): number {
    const box = Math.min(hostWidth * (1 - gap), size * columns)
    const divisor = Math.min(columns, Math.ceil(box / size))
    return box / divisor - (gap / (1 - gap)) * box
  }

  it('turns a text width into the renderer page width, in scrolled and paginated views', () => {
    const base = { gap: 0.05, hostWidth: 2560, pageCap: 1600 }
    expect(inlineSizeForLine({ ...base, lineWidth: 600, flow: 'scrolled', columns: 2 })).toBe(600)
    for (const columns of [1, 2]) {
      const size = inlineSizeForLine({ ...base, lineWidth: 600, flow: 'paginated', columns })
      expect(paginatedText(size, base.hostWidth, columns, base.gap)).toBeCloseTo(600, 0)
    }
  })

  it('never lets text run past the limit when the paginator shows fewer columns than asked', () => {
    const size = inlineSizeForLine({ lineWidth: 400, flow: 'paginated', columns: 2, gap: 0.2, hostWidth: 800, pageCap: 720 })
    expect(paginatedText(size, 800, 2, 0.2)).toBeLessThanOrEqual(400.5)
    for (const lineWidth of [240, 400, 560, 800])
      for (const hostWidth of [390, 800, 1024, 1440, 2560])
        for (const columns of [1, 2])
          for (const gap of [0.05, 0.07, 0.2])
            for (const pageCap of [400, 720, 1600]) {
              const limit = inlineSizeForLine({ lineWidth, flow: 'paginated', columns, gap, hostWidth, pageCap })
              expect(paginatedText(limit, hostWidth, columns, gap)).toBeLessThanOrEqual(lineWidth + 0.5)
            }
  })

  it('keeps the limit at the rounding boundary where the size is checked before it is rounded', () => {
    const size = inlineSizeForLine({ lineWidth: 600, flow: 'paginated', columns: 2, gap: 0.05, hostWidth: 706, pageCap: 1600 })
    expect(paginatedText(size, 706, 2, 0.05)).toBeLessThanOrEqual(600.5)
  })

  it('falls back to the page width instead of looping when the line width is not positive', () => {
    for (const lineWidth of [0, -20, Number.NaN])
      expect(inlineSizeForLine({ lineWidth, flow: 'paginated', columns: 2, gap: 0.05, hostWidth: 1440, pageCap: 720 })).toBe(720)
  })

  it('gives no width when the chapter spacing brings the line to zero or less', () => {
    const frame = document.createElement('iframe')
    document.body.append(frame)
    const doc = frame.contentDocument!
    doc.body.innerHTML = '<p>Text</p>'
    const view = doc.defaultView!
    vi.spyOn(view, 'getComputedStyle').mockImplementation((el) => {
      const live = (value: string) => ((el as Element).isConnected ? value : '')
      return {
        get letterSpacing() {
          return live('-1px')
        },
        get wordSpacing() {
          return live('0px')
        },
      } as CSSStyleDeclaration
    })
    vi.spyOn(view.Element.prototype, 'getBoundingClientRect').mockReturnValue(rect(0, 0, 60, 0))
    expect(measureLineWidth(doc, 60)).toBeNull()
    vi.restoreAllMocks()
    frame.remove()
  })

  /** The width measured for 10 characters, where text is 10 px wide per px of font size. */
  function measuredIn(markup: string): number | null {
    const frame = document.createElement('iframe')
    document.body.append(frame)
    const doc = frame.contentDocument!
    doc.body.innerHTML = markup
    const view = doc.defaultView!
    vi.spyOn(view.Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return rect(0, 0, (Number.parseFloat(view.getComputedStyle(this.parentElement!).fontSize) || 0) * 10, 0)
    })
    const width = measureLineWidth(doc, 10)
    vi.restoreAllMocks()
    frame.remove()
    return width
  }
  const prose = (size: number, count = 1) =>
    Array.from({ length: count }, () => `<p style="font-size: ${size}px">A running paragraph of ordinary length in the chapter.</p>`).join('')

  it('measures in the running text when quotes outnumber its paragraphs', () => {
    const quotes = Array.from(
      { length: 3 },
      () => '<blockquote><p style="font-size: 12px">A running paragraph of ordinary length in the chapter.</p></blockquote>',
    ).join('')
    expect(measuredIn(`${quotes}${prose(16, 2)}`)).toBe(160)
  })

  it('measures in the running text when a chapter has only a title and one paragraph', () => {
    expect(measuredIn(`<p style="font-size: 30px">Title</p>${prose(16)}`)).toBe(160)
  })

  it('measures in the running text of a book that sets all of it in quotes', () => {
    expect(measuredIn(`<blockquote><p style="font-size: 30px">Title</p>${prose(16, 2)}</blockquote>`)).toBe(160)
  })

  it('measures in div paragraphs under a paragraph title', () => {
    const divs = Array.from(
      { length: 3 },
      () => '<div data-bo-focus-block style="font-size: 16px">A running paragraph of ordinary length in the chapter.</div>',
    ).join('')
    expect(measuredIn(`<p style="font-size: 30px">Title</p>${divs}`)).toBe(160)
  })

  it('measures in the running text, not in an epigraph or a styled title that comes first', () => {
    const frame = document.createElement('iframe')
    document.body.append(frame)
    const doc = frame.contentDocument!
    const prose = Array.from({ length: 5 }, (_, index) => `<p style="font-size: 16px">Prose ${index}</p>`).join('')
    doc.body.innerHTML = `<p style="font-size: 30px">Title</p><blockquote><p style="font-size: 12px">Epigraph</p></blockquote>${prose}`
    const view = doc.defaultView!
    vi.spyOn(view.Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return rect(0, 0, (Number.parseFloat(view.getComputedStyle(this.parentElement!).fontSize) || 0) * 10, 0)
    })
    expect(measureLineWidth(doc, 10)).toBe(160)
    vi.restoreAllMocks()
    frame.remove()
  })

  it('counts the chapter letter and word spacing while the probe is still in the page', () => {
    const frame = document.createElement('iframe')
    document.body.append(frame)
    const doc = frame.contentDocument!
    doc.body.innerHTML = '<p>Text</p>'
    const view = doc.defaultView!
    vi.spyOn(view, 'getComputedStyle').mockImplementation((el) => {
      const live = (value: string) => ((el as Element).isConnected ? value : '')
      return {
        get letterSpacing() {
          return live('3px')
        },
        get wordSpacing() {
          return live('6px')
        },
      } as CSSStyleDeclaration
    })
    vi.spyOn(view.Element.prototype, 'getBoundingClientRect').mockReturnValue(rect(0, 0, 240, 0))
    expect(measureLineWidth(doc, 30)).toBe(240 + 30 * 3 + 5 * 6)
    vi.restoreAllMocks()
    frame.remove()
  })

  it('caps the renderer page width at the line limit, never below the large text floor', () => {
    const state = useReaderState()
    const attributes: Record<string, string> = {}
    const renderer = {
      setAttribute: (name: string, value: string) => (attributes[name] = value),
      removeAttribute: () => {},
    } as unknown as FoliateRenderer
    state.applyToRenderer(renderer, { maxInlineSize: 500, minInlineSize: 200 })
    expect(attributes['max-inline-size']).toBe('500px')
    state.applyToRenderer(renderer, { maxInlineSize: 150, minInlineSize: 200 })
    expect(attributes['max-inline-size']).toBe('200px')
    state.applyToRenderer(renderer, {})
    expect(attributes['max-inline-size']).toBe('720px')
  })
})

describe('line limit and late fonts', () => {
  beforeEach(() => {
    localStorage.clear()
    apiMock.mockReset()
    apiMock.mockResolvedValue({ ok: false, json: async () => ({}) })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('measures the line again once a font chosen later finishes loading, and stops when the reader closes', async () => {
    let glyphs = 300
    const frame = document.createElement('iframe')
    document.body.append(frame)
    const doc = frame.contentDocument!
    doc.body.innerHTML = '<p>One</p>'
    const measure = vi.spyOn(doc.defaultView!.Element.prototype, 'getBoundingClientRect').mockImplementation(() => rect(0, 0, glyphs, 0))
    const fonts = Object.assign(new EventTarget(), { ready: Promise.resolve() })
    Object.defineProperty(doc, 'fonts', { value: fonts })
    const renderer = Object.assign(new EventTarget(), { setAttribute: () => {}, removeAttribute: () => {}, getContents: () => [{ index: 0, doc }] })
    let api!: ReturnType<typeof useReaderComfort>
    const wrapper = mount(
      defineComponent({
        setup() {
          api = useReaderComfort({
            bookSettings: useReaderSettings(32, 'epub'),
            readerState: useReaderState(),
            mediaOverlay: useMediaOverlay(),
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
    api.updateComfort({ maxLineChars: 40 })
    await nextTick()
    api.onChapterLoad(doc)
    await Promise.resolve()
    const before = api.rendererOptions().maxInlineSize

    glyphs = 360
    fonts.dispatchEvent(new Event('loadingdone'))
    const after = api.rendererOptions().maxInlineSize
    expect(after).not.toBe(before)

    wrapper.unmount()
    const calls = measure.mock.calls.length
    fonts.dispatchEvent(new Event('loadingdone'))
    expect(measure.mock.calls.length).toBe(calls)
    frame.remove()
  })
})

describe('fixed-layout books', () => {
  beforeEach(() => {
    localStorage.clear()
    apiMock.mockReset()
    apiMock.mockResolvedValue({ ok: false, json: async () => ({}) })
  })

  function chapterStyle(isFixedLayout: boolean): Promise<string> {
    const doc = document.implementation.createHTMLDocument('chapter')
    doc.body.innerHTML = '<p>One</p><p>Two</p>'
    const renderer = Object.assign(new EventTarget(), { setAttribute: () => {}, removeAttribute: () => {}, getContents: () => [{ index: 0, doc }] })
    let api!: ReturnType<typeof useReaderComfort>
    const wrapper = mount(
      defineComponent({
        setup() {
          api = useReaderComfort({
            bookSettings: useReaderSettings(30, 'epub'),
            readerState: useReaderState(),
            mediaOverlay: useMediaOverlay(),
            shouldApplyStyles: ref(true),
            isFixedLayout: ref(isFixedLayout),
            containerRef: ref(null),
            foliateView: ref(null),
            getRenderer: () => renderer,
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
    api.updateComfort({ lineFocus: true, plainAlignment: true, maxLineChars: 60, bionicReading: true, readingRuler: true })
    return nextTick().then(() => {
      api.onChapterLoad(doc)
      const css = doc.getElementById('bo-reader-comfort')?.textContent ?? ''
      const options = api.rendererOptions()
      wrapper.unmount()
      return `${css}\nmaxInlineSize=${options.maxInlineSize ?? 'none'}\nbold=${doc.querySelectorAll('b.bo-bionic').length}`
    })
  }

  it('applies no aid whose switch the settings hide there, and keeps the narration highlight', async () => {
    const fixed = await chapterStyle(true)
    expect(fixed).not.toContain(LINE_FOCUS_CURRENT_CLASS)
    expect(fixed).not.toContain('text-align: start')
    expect(fixed).toContain('maxInlineSize=none')
    expect(fixed).toContain('bold=0')
    expect(fixed).toContain('-epub-media-overlay-active')

    const flowing = await chapterStyle(false)
    expect(flowing).toContain(LINE_FOCUS_CURRENT_CLASS)
    expect(flowing).toContain('text-align: start')
    expect(flowing).not.toContain('maxInlineSize=none')
  })
})

describe('line focus during read-along', () => {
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

  afterEach(() => {
    overlay.stop()
    vi.restoreAllMocks()
  })

  it('keeps the narrated paragraph bright, and lets the paragraph being read lead while the reader scrolled away', async () => {
    const doc = document.implementation.createHTMLDocument('chapter')
    doc.body.innerHTML = '<p id="a">One</p><p id="b"><span id="w">Two</span></p><p id="c">Three</p>'
    const renderer = Object.assign(new EventTarget(), {
      scrolled: true,
      setAttribute: () => {},
      removeAttribute: () => {},
      getContents: () => [{ index: 0, doc }],
    })
    const view = Object.assign(new EventTarget(), { renderer })
    let api!: ReturnType<typeof useReaderComfort>
    const wrapper = mount(
      defineComponent({
        setup() {
          api = useReaderComfort({
            bookSettings: useReaderSettings(31, 'epub'),
            readerState: useReaderState(),
            mediaOverlay: useMediaOverlay(),
            shouldApplyStyles: ref(true),
            isFixedLayout: ref(false),
            containerRef: ref(null),
            foliateView: ref(view),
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
    api.updateComfort({ lineFocus: true })
    const mo = Object.assign(new EventTarget(), {
      start: vi.fn<() => void>(),
      pause: vi.fn<() => void>(),
      resume: vi.fn<() => void>(),
      stop: vi.fn<() => void>(),
      next: vi.fn<() => void>(),
      prev: vi.fn<() => void>(),
      setRate: vi.fn<(rate: number) => void>(),
      setVolume: vi.fn<(volume: number) => void>(),
    })
    overlay.start(mo as never, () => undefined, { bookId: 1, bookFileId: 2, title: 'Book', author: null, coverUrl: null } as never)
    api.onChapterLoad(doc)
    mo.dispatchEvent(new CustomEvent('highlight', { detail: { text: 'ch.xhtml#w', sectionIndex: 0 } }))
    await nextTick()
    expect(doc.getElementById('b')!.classList.contains(LINE_FOCUS_CURRENT_CLASS)).toBe(true)

    view.dispatchEvent(new Event('wheel'))
    expect(api.followPaused.value).toBe(true)
    const range = doc.createRange()
    range.selectNodeContents(doc.getElementById('c')!)
    api.onRelocate(range, 'scroll')
    mo.dispatchEvent(new CustomEvent('highlight', { detail: { text: 'ch.xhtml#w', sectionIndex: 0 } }))
    await nextTick()
    expect(doc.getElementById('c')!.classList.contains(LINE_FOCUS_CURRENT_CLASS)).toBe(true)

    await api.resumeFollow()
    await nextTick()
    expect(doc.getElementById('b')!.classList.contains(LINE_FOCUS_CURRENT_CLASS)).toBe(true)
    wrapper.unmount()
  })
})
