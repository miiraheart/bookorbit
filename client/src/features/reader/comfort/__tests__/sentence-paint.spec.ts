import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SentenceMark } from '../lib/narration-highlight'
import { createSentencePaint, lineBoxes, printedRange, type PageLayer } from '../lib/sentence-paint'
import { Overlayer } from '../../../../../public/assets/foliate/overlayer.js'

const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom })
const byId = (...ids: string[]) => ids.map((id) => document.getElementById(id)!)
const PAINTED = 'data-bo-sentence-painted'
const NAME = 'bo-read-along-sentence'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('a printed sentence with its punctuation', () => {
  it.each([
    ['the spaces and the full stop', '<p><b id="a">You</b> <b id="b">know</b>. Then</p>', 'You know.'],
    ['an opening and a closing quote', '<p>Before. “<b id="a">You</b> <b id="b">know</b>?” Then</p>', '“You know?”'],
    ['French quotes with their hard spaces', '<p>«\u00A0<b id="a">Tu</b> <b id="b">sais</b>\u00A0!\u00A0» Puis</p>', '«\u00A0Tu sais\u00A0!\u00A0»'],
    ['punctuation split over other elements', '<p>Before <i>“</i><b id="a">You</b> <b id="b">know</b><i>.</i>” Then</p>', '“You know.”'],
    ['no closing quote of the sentence before', '<p>“<b>No</b>.” <b id="a">You</b> <b id="b">know</b>.</p>', 'You know.'],
    ['no closing French quote of the sentence before', '<p><b>Non</b>\u00A0!\u00A0» <b id="a">Tu</b> <b id="b">sais</b>.</p>', 'Tu sais.'],
    ['the dash that opens a line of dialogue', '<p>- <b id="a">You</b> <b id="b">know</b>?</p>', '- You know?'],
    ['no opening quote of the next sentence', '<p><b id="a">You</b> <b id="b">know</b>. “Then”</p>', 'You know.'],
    ['no opening French quote of the next sentence', '<p><b id="a">Tu</b> <b id="b">sais</b>\u00A0!\u00A0» « Puis</p>', 'Tu sais\u00A0!\u00A0»'],
    ['no dash of the next line', '<p><b id="a">You</b> <b id="b">know</b>.<br>- Then</p>', 'You know.'],
    ['no text nobody reads', '<p>Chapter 12 <b id="a">You</b> <b id="b">know</b> 13</p>', 'You know'],
    ['nothing of the next paragraph', '<p><b id="a">You</b> <b id="b">know</b></p><p>- Then</p>', 'You know'],
  ])('takes %s', (_label, html, text) => {
    document.body.innerHTML = html
    expect(printedRange(byId('a', 'b')).toString()).toBe(text)
  })
})

describe('the boxes a sentence is drawn in', () => {
  it('joins words and spaces on a line, and keeps lines apart', () => {
    const rects = [box(0, 0, 30, 20), box(30, 1, 35, 19), box(35, 0, 80, 22), box(0, 30, 50, 50)]
    expect(lineBoxes(rects, false)).toEqual([box(0, 0, 80, 22), box(0, 30, 50, 50)])
  })

  it('keeps a line at the foot of one column or page apart from one at the same height in the next', () => {
    expect(lineBoxes([box(400, 0, 500, 20), box(100, 0, 360, 20)], false)).toEqual([box(100, 0, 360, 20), box(400, 0, 500, 20)])
  })

  it('joins text that runs from right to left', () => {
    expect(lineBoxes([box(60, 0, 100, 20), box(55, 0, 60, 20), box(10, 0, 55, 20)], false)).toEqual([box(10, 0, 100, 20)])
  })

  it('keeps the lines beside a drop cap apart', () => {
    const lines = [box(40, 0, 300, 20), box(40, 20, 300, 40), box(40, 40, 300, 60)]
    expect(lineBoxes([box(0, 0, 40, 60), ...lines], false)).toEqual(lines)
  })

  it('follows the lines of vertical text', () => {
    expect(lineBoxes([box(80, 0, 100, 40), box(80, 40, 100, 90), box(50, 0, 70, 30)], true)).toEqual([box(80, 0, 100, 90), box(50, 0, 70, 30)])
  })
})

describe('painting the sentence in one piece', () => {
  const registry = new Map<string, { ranges: Range[] }>()
  let mark: SentenceMark | null
  let layer: { add: ReturnType<typeof vi.fn<PageLayer['add']>>; remove: ReturnType<typeof vi.fn<PageLayer['remove']>> }
  const paint = () => createSentencePaint({ mark: () => mark, layerOf: () => layer })
  const painted = () => document.querySelectorAll(`[${PAINTED}]`).length

  beforeEach(() => {
    registry.clear()
    layer = { add: vi.fn<PageLayer['add']>(), remove: vi.fn<PageLayer['remove']>() }
    document.body.innerHTML = '<p>“<b id="a">You</b> <b id="b">know</b>.” <b id="c">Then</b></p>'
    vi.stubGlobal('CSS', { ...CSS, escape: CSS.escape, highlights: registry })
    vi.stubGlobal(
      'Highlight',
      class {
        ranges: Range[]
        constructor(...ranges: Range[]) {
          this.ranges = ranges
        }
      },
    )
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('fills the whole sentence, and takes the fill off its words', () => {
    mark = { rule: 'fill', line: null }
    const sentence = paint()
    sentence.show(byId('a', 'b'))
    expect(registry.get(NAME)!.ranges.map(String)).toEqual(['“You know.”'])
    expect(painted()).toBe(2)
    sentence.hide()
    expect(registry.size).toBe(0)
    expect(painted()).toBe(0)
  })

  it('gives weight to what is printed between the words, which keep their own', () => {
    mark = { rule: 'weight', line: null }
    paint().show(byId('a', 'b'))
    expect(registry.get(NAME)!.ranges.map(String)).toEqual(['“', ' ', '.”'])
    expect(painted()).toBe(0)
  })

  it.each(['underline', 'outline', 'dotted'] as const)('draws the %s on the page layer, one shape for each line', (kind) => {
    mark = { rule: null, line: { kind, color: '#aa0000' } }
    const sentence = paint()
    sentence.show(byId('a', 'b'))
    const [key, range, draw, options] = layer.add.mock.calls[0]!
    expect(range.toString()).toBe('“You know.”')
    expect(options).toEqual({ decorative: true })
    const drawn = draw([box(0, 0, 30, 20), box(30, 0, 60, 20), box(0, 30, 20, 50)])
    expect(drawn.children).toHaveLength(2)
    expect(drawn.getAttribute('stroke')).toBe('#aa0000')
    expect(painted()).toBe(2)
    sentence.hide()
    expect(layer.remove).toHaveBeenLastCalledWith(key)
    expect(painted()).toBe(0)
  })

  it('paints a fill and a line together, or neither when one of them cannot be', () => {
    mark = { rule: 'fill', line: { kind: 'underline', color: '#aa0000' } }
    paint().show(byId('a', 'b'))
    expect([registry.size, layer.add.mock.calls.length, painted()]).toEqual([1, 1, 2])
    registry.clear()
    document.querySelectorAll(`[${PAINTED}]`).forEach((el) => el.removeAttribute(PAINTED))
    createSentencePaint({ mark: () => mark, layerOf: () => null }).show(byId('a', 'b'))
    expect([registry.size, painted()]).toEqual([0, 0])
  })

  it('draws each line on the side the browser draws it for a sentence the book tags', () => {
    const word = document.getElementById('a')!
    word.style.fontSize = '10px'
    const lineIn = (kind: 'underline' | 'dotted', writingMode: string) => {
      word.style.writingMode = writingMode
      mark = { rule: null, line: { kind, color: '#aa0000' } }
      layer.add.mockClear()
      paint().show(byId('a', 'b'))
      const line = layer.add.mock.calls[0]![2]([box(10, 20, 30, 90)]).firstElementChild!
      return ['x1', 'y1', 'x2', 'y2'].map((name) => Number(line.getAttribute(name)))
    }
    expect(lineIn('underline', 'horizontal-tb')).toEqual([10, 91, 30, 91])
    expect(lineIn('underline', 'vertical-rl')).toEqual([9, 20, 9, 90])
    expect(lineIn('underline', 'vertical-lr')).toEqual([9, 20, 9, 90])
    // The dotted line stands for a border at the block end, which changes side.
    expect(lineIn('dotted', 'horizontal-tb')).toEqual([10, 90, 30, 90])
    expect(lineIn('dotted', 'vertical-rl')).toEqual([10, 20, 10, 90])
    expect(lineIn('dotted', 'vertical-lr')).toEqual([30, 20, 30, 90])
  })

  it('leaves the words lit one by one in a browser without the highlight registry, or a page without a layer', () => {
    vi.stubGlobal('CSS', { escape: CSS.escape })
    mark = { rule: 'fill', line: null }
    paint().show(byId('a', 'b'))
    expect(painted()).toBe(0)
    mark = { rule: null, line: { kind: 'underline', color: '#aa0000' } }
    createSentencePaint({ mark: () => mark, layerOf: () => null }).show(byId('a', 'b'))
    expect(painted()).toBe(0)
  })

  it('paints anew when the style changes, and nothing once only the word is to be lit', () => {
    mark = { rule: 'fill', line: null }
    const sentence = paint()
    sentence.show(byId('a', 'b'))
    mark = { rule: null, line: { kind: 'outline', color: '#aa0000' } }
    sentence.refresh()
    expect(registry.size).toBe(0)
    expect(layer.add).toHaveBeenCalledTimes(1)
    layer.remove.mockClear()
    mark = null
    sentence.refresh()
    expect(painted()).toBe(0)
    expect(layer.remove).toHaveBeenCalledWith(NAME)
    expect(layer.add).toHaveBeenCalledTimes(1)
  })

  it('is not taken off by a page that lit another sentence before', () => {
    mark = { rule: 'fill', line: null }
    const sentence = paint()
    const before = byId('a', 'b')
    sentence.show(before)
    const now = byId('b', 'c')
    sentence.show(now)
    sentence.hide(before)
    expect(painted()).toBe(2)
    sentence.hide(now)
    expect(painted()).toBe(0)
  })

  it('is never what a click on the page finds', () => {
    const overlayer = new Overlayer() as unknown as PageLayer & { hitTest: (at: { x: number; y: number }) => unknown[] }
    const range = { getClientRects: () => [box(0, 0, 100, 100)] } as unknown as Range
    const draw = () => document.createElementNS('http://www.w3.org/2000/svg', 'g')
    overlayer.add('annotation', range, draw, { decorative: false })
    overlayer.add('sentence', range, draw, { decorative: true })
    expect(overlayer.hitTest({ x: 5, y: 5 })).toEqual(['annotation', range])
  })
})
