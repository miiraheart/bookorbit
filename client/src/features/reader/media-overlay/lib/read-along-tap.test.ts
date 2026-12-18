import { afterEach, describe, expect, it, vi } from 'vitest'
import { readAlongMayTakeTap, textTapRange, type ReadAlongTapContext } from './read-along-tap'
import { mediaOverlaySentenceTouching } from './media-overlay-range'

const base: ReadAlongTapContext = {
  sessionOpen: true,
  lyricsOpen: false,
  hasSelection: false,
  closedSelectionPopup: false,
  viewportY: 400,
  viewportHeight: 800,
  sinceScrollMs: 5000,
}

describe('readAlongMayTakeTap', () => {
  it.each<[string, Partial<ReadAlongTapContext>, boolean]>([
    ['a tap in the page while read-along is open', {}, true],
    ['no read-along session', { sessionOpen: false }, false],
    ['the lyrics view handles its own taps', { lyricsOpen: true }, false],
    ['text is selected', { hasSelection: true }, false],
    ['the tap closes the selection popup', { closedSelectionPopup: true }, false],
    ['the tap stops a scrolling page', { sinceScrollMs: 100 }, false],
    ['the top band keeps the reader controls', { viewportY: 40 }, false],
    ['the bottom band keeps the reader controls', { viewportY: 760 }, false],
    ['just below the top band', { viewportY: 64 }, true],
    ['just above the bottom band', { viewportY: 736 }, true],
  ])('%s', (_, change, expected) => {
    expect(readAlongMayTakeTap({ ...base, ...change })).toBe(expected)
  })
})

function page(body: string): Document {
  return new DOMParser().parseFromString(`<!doctype html><html><body>${body}</body></html>`, 'text/html')
}

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, right: left + width, bottom: top + height, width, height }) as DOMRect

/** Points the browser's hit test at `element` and its caret at `offset` of `text`, drawn at `drawn`. */
function hitTest(doc: Document, element: Element | null, caret: { text: Text; offset: number } | null, drawn: DOMRect | null) {
  doc.elementFromPoint = vi.fn<Document['elementFromPoint']>(() => element)
  ;(doc as Document & { caretRangeFromPoint: (x: number, y: number) => Range | null }).caretRangeFromPoint = () => {
    if (!caret) return null
    const range = doc.createRange()
    range.setStart(caret.text, caret.offset)
    return range
  }
  Range.prototype.getClientRects = (() => (drawn ? [drawn] : [])) as unknown as Range['getClientRects']
}

describe('textTapRange', () => {
  const original = Range.prototype.getClientRects
  afterEach(() => {
    Range.prototype.getClientRects = original
  })

  const body =
    '<div id="wrap"><p id="p1"><span id="s1">The keeper climbed. </span><span id="s2">Salt crusted the rail.</span></p><p id="p2"><span id="s3">Gulls circled.</span></p></div>'

  it('is the character drawn under the point, and nothing around it', () => {
    const doc = page(body)
    const text = doc.getElementById('s2')!.firstChild as Text
    hitTest(doc, doc.getElementById('s2'), { text, offset: 5 }, rect(100, 100, 8, 20))

    const range = textTapRange(doc, 104, 110)!

    expect([range.startContainer, range.startOffset, range.endOffset]).toEqual([text, 5, 6])
    expect(range.intersectsNode(doc.getElementById('s1')!)).toBe(false)
    expect(range.intersectsNode(doc.getElementById('s3')!)).toBe(false)
  })

  it('is null when the caret snapped to text away from the point, even in an element with text of its own', () => {
    const doc = page('<p id="p">Plain text in a paragraph.</p>')
    const text = doc.getElementById('p')!.firstChild as Text
    hitTest(doc, doc.getElementById('p'), { text, offset: 25 }, rect(10, 10, 8, 20))

    expect(textTapRange(doc, 300, 110)).toBeNull()
  })

  it.each([
    ['the page body', '<p>Text</p>', 'body'],
    ['a wrapper holding only blocks', body, 'wrap'],
    ['a link', '<p><a id="a" href="#n1">note</a></p>', 'a'],
    ['a picture', '<p><img id="i" alt=""></p>', 'i'],
  ])('is null on %s', (_, html, id) => {
    const doc = page(html)
    const element = id === 'body' ? doc.body : doc.getElementById(id)
    hitTest(doc, element, null, null)

    expect(textTapRange(doc, 10, 10)).toBeNull()
  })

  it('takes a character of text that sits right in the body', () => {
    const doc = page('Bare narrated text in the body.')
    const text = doc.body.firstChild as Text
    hitTest(doc, doc.body, { text, offset: 3 }, rect(100, 100, 8, 20))

    const range = textTapRange(doc, 104, 110)!

    expect([range.startContainer, range.startOffset, range.endOffset]).toEqual([text, 3, 4])
  })

  it('is null when nothing is under the point', () => {
    const doc = page(body)
    hitTest(doc, null, null, null)

    expect(textTapRange(doc, 10, 10)).toBeNull()
  })
})

describe('mediaOverlaySentenceTouching', () => {
  const words =
    '<p id="p"><span id="s0"><span id="s0-w0">Waves</span> <span id="s0-w1">broke</span>. </span><span id="s1"><span id="s1-w0">Nets</span> <span id="s1-w1">dried</span>.</span></p>'
  const items = [
    { text: 'c.xhtml#s0-w0', sentence: 'c.xhtml#s0' },
    { text: 'c.xhtml#s0-w1', sentence: 'c.xhtml#s0' },
    { text: 'c.xhtml#s1-w0', sentence: 'c.xhtml#s1' },
    { text: 'c.xhtml#s1-w1', sentence: 'c.xhtml#s1' },
  ]

  it('plays the tapped sentence from its first word', () => {
    const doc = page(words)
    const range = doc.createRange()
    range.setStart(doc.getElementById('s1-w1')!.firstChild!, 2)
    range.setEndAfter(doc.getElementById('p')!)
    const filter = mediaOverlaySentenceTouching(range)

    expect(items.findIndex((item, i) => filter(item, i, items))).toBe(2)
  })

  it('plays the sentence when the tap lands on a space between its words', () => {
    const doc = page(words)
    const range = doc.createRange()
    const space = doc.getElementById('s1-w0')!.nextSibling!
    range.setStart(space, 0)
    range.setEnd(space, 1)
    const filter = mediaOverlaySentenceTouching(range)

    expect(items.findIndex((item, i) => filter(item, i, items))).toBe(2)
  })

  it('accepts nothing for a tap on text that is not narrated, even beside narrated text', () => {
    const doc = page('<p><span id="u">Unnarrated.</span><span id="s">Narrated.</span></p>')
    const range = doc.createRange()
    range.setStart(doc.getElementById('u')!.firstChild!, 2)
    range.setEnd(doc.getElementById('u')!.firstChild!, 3)
    const filter = mediaOverlaySentenceTouching(range)
    const narrated = [{ text: 'c.xhtml#s', sentence: null }]

    expect(narrated.some((item, i) => filter(item, i, narrated))).toBe(false)
  })

  it('takes an item without a sentence on its own', () => {
    const doc = page(words)
    const range = doc.createRange()
    range.selectNodeContents(doc.getElementById('s0-w1')!)
    const flat = items.map((item) => ({ ...item, sentence: null }))
    const filter = mediaOverlaySentenceTouching(range)

    expect(flat.findIndex((item, i) => filter(item, i, flat))).toBe(1)
  })
})
