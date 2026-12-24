import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { applyBionic, bionicLength, BIONIC_CLASS, removeBionic } from '../lib/bionic'

type Cfi = {
  fromRange: (range: Range) => string
  toRange: (doc: Document, parts: unknown) => Range
  parse: (cfi: string) => unknown
}

let CFI: Cfi
let uncollapse: (range: Range) => Range | Element
let anchorIn: (anchor: unknown, doc: Document) => Range | Element | null
let getVisibleRange: (doc: Document, start: number, end: number, mapRect: (rect: DOMRect) => { left: number; right: number }) => Range

afterEach(() => (document.body.innerHTML = ''))

beforeAll(async () => {
  Object.assign(globalThis, { NodeFilter: window.NodeFilter, Node: window.Node })
  const path = '../../../../../public/assets/foliate/epubcfi.js'
  CFI = (await import(/* @vite-ignore */ path)) as Cfi
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  const paginator = '../../../../../public/assets/foliate/paginator.js'
  ;({ uncollapse, anchorIn, getVisibleRange } = (await import(/* @vite-ignore */ paginator)) as {
    uncollapse: typeof uncollapse
    anchorIn: typeof anchorIn
    getVisibleRange: typeof getVisibleRange
  })
})

const CHAPTER = `<!DOCTYPE html><html><head><title>Ch</title></head><body>
<h1 id="h">Chapter One</h1>
<p id="p1">Reading is <em>wonderful</em> today, isn't it?</p>
<p id="p2"><span id="s1">A small cat.</span> <span id="s2">Élan vital!</span></p>
<pre id="code">const x = 1</pre>
</body></html>`

function chapter(): Document {
  return new DOMParser().parseFromString(CHAPTER, 'text/html')
}

/** A chapter in its own frame, as the reader shows it: only such a document has computed styles. */
function shownPage(body: string): Document {
  const frame = document.body.appendChild(document.createElement('iframe'))
  frame.contentDocument!.body.innerHTML = body
  return frame.contentDocument!
}

function textRange(doc: Document, id: string, start: number, end: number): Range {
  const walker = doc.createTreeWalker(doc.getElementById(id)!, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text)
  const locate = (offset: number): [Text, number] => {
    let sum = 0
    for (const node of nodes) {
      if (sum + node.length >= offset) return [node, offset - sum]
      sum += node.length
    }
    throw new Error('offset out of range')
  }
  const range = doc.createRange()
  range.setStart(...locate(start))
  range.setEnd(...locate(end))
  return range
}

describe('bionic emphasis', () => {
  it('bolds the first part of each word', () => {
    expect([1, 2, 3, 4, 5, 8, 10].map(bionicLength)).toEqual([1, 1, 1, 2, 2, 4, 4])
    const doc = chapter()
    applyBionic(doc)
    const p1 = doc.getElementById('p1')!
    expect(p1.textContent).toBe("Reading is wonderful today, isn't it?")
    expect(Array.from(p1.querySelectorAll(`b.${BIONIC_CLASS}`)).map((b) => b.textContent)).toEqual(['Rea', 'i', 'wond', 'to', 'is', 'i'])
    expect(doc.getElementById('s2')!.querySelector('b')!.textContent).toBe('Él')
  })

  it('keeps French words whole: accents stay on their letter, a soft hyphen never splits a word', () => {
    const doc = new DOMParser().parseFromString('<p id="p">re\u0302ve extra\u00ADordinaire l\u2019homme</p>', 'text/html')
    applyBionic(doc)
    const p = doc.getElementById('p')!
    const heads = Array.from(p.querySelectorAll(`b.${BIONIC_CLASS}`)).map((b) => b.textContent)
    expect(heads).toEqual(['re\u0302', 'extra\u00ADo', 'l\u2019ho'])
    expect(p.textContent).toBe('re\u0302ve extra\u00ADordinaire l\u2019homme')
    for (const b of p.querySelectorAll('b')) expect(b.nextSibling?.textContent?.charAt(0)).not.toMatch(/\p{M}/u)
  })

  it('treats a contraction or an elision as one word, so only its start is bold', () => {
    const doc = new DOMParser().parseFromString("<p id=\"p\">isn't don\u2019t it's l'homme qu\u2019il aujourd'hui rock 'n' roll</p>", 'text/html')
    applyBionic(doc)
    const p = doc.getElementById('p')!
    expect(Array.from(p.querySelectorAll('b')).map((b) => b.textContent)).toEqual(['is', 'do', 'i', "l'ho", 'qu', 'aujo', 'ro', 'n', 'ro'])
    expect(p.textContent).toBe("isn't don\u2019t it's l'homme qu\u2019il aujourd'hui rock 'n' roll")
  })

  it('leaves Indic scripts whole, where a cut inside a word breaks its conjuncts', () => {
    const doc = new DOMParser().parseFromString(
      '<p id="hi">\u0928\u092e\u0938\u094d\u0924\u0947</p><p id="bn">\u09a8\u09ae\u09b8\u09cd\u0995\u09be\u09b0</p><p id="ta">\u0bb5\u0ba3\u0b95\u0bcd\u0b95\u0bae\u0bcd</p><p id="ml">\u0d28\u0d2e\u0d38\u0d4d\u0d15\u0d3e\u0d30\u0d02</p>',
      'text/html',
    )
    applyBionic(doc)
    for (const id of ['hi', 'bn', 'ta', 'ml']) expect(doc.getElementById(id)!.querySelector('b')).toBeNull()
  })

  it('leaves scripts without spaces or with joined letters as they are', () => {
    const doc = new DOMParser().parseFromString(
      '<p id="cjk">\u732b\u304c\u597d\u304d\u3067\u3059</p><p id="ar">\u0645\u0631\u062d\u0628\u0627</p><p id="mix">\u732b and cat</p>',
      'text/html',
    )
    applyBionic(doc)
    expect(doc.getElementById('cjk')!.querySelector('b')).toBeNull()
    expect(doc.getElementById('ar')!.querySelector('b')).toBeNull()
    expect(Array.from(doc.getElementById('mix')!.querySelectorAll('b')).map((b) => b.textContent)).toEqual(['a', 'c'])
    expect(doc.getElementById('mix')!.textContent).toBe('\u732b and cat')
  })

  it('leaves a word whole when its joined letters come after a Latin elision', () => {
    const doc = new DOMParser().parseFromString('<p id="el">l\'\u0627\u0644\u0639\u0631\u0628\u064a\u0629 text</p>', 'text/html')
    applyBionic(doc)
    expect(Array.from(doc.getElementById('el')!.querySelectorAll('b')).map((b) => b.textContent)).toEqual(['te'])
    expect(doc.getElementById('el')!.textContent).toBe("l'\u0627\u0644\u0639\u0631\u0628\u064a\u0629 text")
  })

  it('leaves a word of supplementary Han characters whole', () => {
    const doc = new DOMParser().parseFromString('<p id="p">\u{20000}\u{20001}\u{20002}\u{20003} and</p>', 'text/html')
    applyBionic(doc)
    expect(Array.from(doc.getElementById('p')!.querySelectorAll('b')).map((b) => b.textContent)).toEqual(['a'])
    expect(doc.getElementById('p')!.textContent).toBe('\u{20000}\u{20001}\u{20002}\u{20003} and')
  })

  it('loads and works in a browser without Intl.Segmenter', async () => {
    vi.resetModules()
    vi.stubGlobal('Intl', { ...Intl, Segmenter: undefined })
    try {
      const fresh = await import('../lib/bionic')
      const doc = new DOMParser().parseFromString('<p id="p">re\u0302ve wonderful</p>', 'text/html')
      fresh.applyBionic(doc)
      expect(Array.from(doc.getElementById('p')!.querySelectorAll('b')).map((b) => b.textContent)).toEqual(['re\u0302', 'wond'])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('leaves code, ids and the narrated sentences in place', () => {
    const doc = chapter()
    applyBionic(doc)
    expect(doc.getElementById('code')!.querySelector('b')).toBeNull()
    expect(doc.getElementById('s1')!.textContent).toBe('A small cat.')
    expect(doc.querySelectorAll(`b.${BIONIC_CLASS}:not([data-bo-inert])`)).toHaveLength(0)
  })

  it('is applied once and removed back to the original markup', () => {
    const doc = chapter()
    const before = doc.body.innerHTML
    applyBionic(doc)
    const count = doc.querySelectorAll(`b.${BIONIC_CLASS}`).length
    applyBionic(doc)
    expect(doc.querySelectorAll(`b.${BIONIC_CLASS}`)).toHaveLength(count)
    removeBionic(doc)
    expect(doc.body.innerHTML).toBe(before)
  })

  it('gives the same locations with the emphasis on or off', () => {
    const plain = chapter()
    const cases: [string, number, number][] = [
      ['p1', 0, 7],
      ['p1', 3, 15],
      ['p1', 12, 25],
      ['s2', 2, 9],
      ['p2', 4, 20],
    ]
    const plainCfis = cases.map(([id, start, end]) => CFI.fromRange(textRange(plain, id, start, end)))

    const bionic = chapter()
    applyBionic(bionic)
    const bionicCfis = cases.map(([id, start, end]) => CFI.fromRange(textRange(bionic, id, start, end)))
    expect(bionicCfis).toEqual(plainCfis)

    for (const [i, cfi] of plainCfis.entries()) {
      const [id, start, end] = cases[i]!
      const expected = textRange(plain, id, start, end).toString()
      expect(CFI.toRange(bionic, CFI.parse(cfi)).toString()).toBe(expected)
    }
  })

  it('puts a place at the start of a word inside that word with the emphasis on, not at the end of the space before it', () => {
    const plain = chapter()
    const atWord = textRange(plain, 'p1', 'Reading '.length, 'Reading '.length)
    const cfi = CFI.fromRange(atWord)
    const bionic = chapter()
    applyBionic(bionic)
    const place = CFI.toRange(bionic, CFI.parse(cfi))
    expect(place.collapsed).toBe(true)
    expect(place.startContainer.nodeType).toBe(Node.TEXT_NODE)
    expect(place.startOffset).toBeLessThan((place.startContainer as Text).length)
    expect((place.startContainer as Text).data.slice(place.startOffset)).toBe('i')
    expect(place.startContainer.parentElement?.classList.contains(BIONIC_CLASS)).toBe(true)
    const plainPlace = CFI.toRange(plain, CFI.parse(cfi))
    expect((plainPlace.startContainer as Text).data.slice(plainPlace.startOffset)).toMatch(/^is/)
  })

  it('scrolls to the letter a place touches, before a word end and after a word start, never to the paragraph itself', () => {
    const text = 'Hello world, it is a test.'
    const page = () => shownPage(`<p id="p">Before.</p><p id="q">${text}</p><p>After.</p>`)
    const plain = page()
    const bionic = page()
    applyBionic(bionic)
    for (let offset = 0; offset <= text.length; offset++) {
      const cfi = CFI.fromRange(textRange(plain, 'q', offset, offset))
      const shown = uncollapse(CFI.toRange(bionic, CFI.parse(cfi)))
      expect('startContainer' in shown, `offset ${offset}`).toBe(true)
      const range = shown as Range
      expect(bionic.getElementById('q')!.contains(range.startContainer), `offset ${offset}`).toBe(true)
      const before = bionic.createRange()
      before.setStart(bionic.getElementById('q')!, 0)
      before.setEnd(range.startContainer, range.startOffset)
      const at = before.toString().length
      const wordEnd = /\S/.test(text[offset - 1] ?? '') && !/\S/.test(text[offset] ?? '')
      const allowed = wordEnd ? [offset - 1] : [offset - 1, offset, offset + 1]
      expect(allowed, `offset ${offset}`).toContain(at)
      expect(range.toString().trim(), `offset ${offset}`).not.toBe('')
    }
  })

  it.each([
    ['a line break', 'line one<br>\nline two'],
    ['a picture', 'line one<img alt="">\nline two'],
    ['a block inside the paragraph', '<span style="display: block">line one</span>\nline two'],
  ])('shows a place at the start of the text after %s on that text, not on the word before it', (_label, html) => {
    const doc = shownPage(`<div id="q">${html}</div>`)
    const q = doc.getElementById('q')!
    applyBionic(doc)
    const lineFeed = [...q.childNodes].find((node) => node.nodeType === Node.TEXT_NODE && node.nodeValue === '\n')!
    const place = doc.createRange()
    place.setStart(lineFeed, 0)
    const shown = uncollapse(place) as Range
    expect(shown.toString()).toBe('l')
    expect(lineFeed.compareDocumentPosition(shown.startContainer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('keeps the place and the text of a range that starts inside a word the emphasis splits', () => {
    const plain = chapter()
    const start = 'Reading is won'.length
    const cfi = CFI.fromRange(textRange(plain, 'p1', start, start + 9))
    const bionic = chapter()
    applyBionic(bionic)
    const range = CFI.toRange(bionic, CFI.parse(cfi))
    expect(range.toString()).toBe('derful to')
    expect(CFI.fromRange(range)).toBe(cfi)
  })

  it('keeps the place of a range that starts or ends on an emphasis wrapper itself, as the visible page range does', () => {
    const plain = chapter()
    const bionic = chapter()
    applyBionic(bionic)
    const wrappers = [...bionic.getElementById('p1')!.querySelectorAll(`b.${BIONIC_CLASS}`)]
    const wonderful = wrappers.find((b) => b.parentElement?.localName === 'em')!
    const today = wrappers.find((b) => b.textContent === 'to')!

    const onWrappers = bionic.createRange()
    onWrappers.setStart(wonderful, 0)
    onWrappers.setEnd(today, today.childNodes.length)
    const em = plain.querySelector('#p1 em')!
    const same = plain.createRange()
    same.setStart(em.firstChild!, 0)
    same.setEnd(em.nextSibling!, 3)
    expect(CFI.fromRange(onWrappers)).toBe(CFI.fromRange(same))
    expect(CFI.toRange(plain, CFI.parse(CFI.fromRange(onWrappers))).toString()).toBe('wonderful to')

    onWrappers.setEnd(today, 0)
    same.setEnd(em.nextSibling!, 1)
    expect(CFI.fromRange(onWrappers)).toBe(CFI.fromRange(same))
  })
})

describe('the place the page engine holds', () => {
  function chapter() {
    const doc = document.implementation.createHTMLDocument('')
    doc.body.innerHTML = '<p>Before</p><p id="spoken">The spoken sentence</p>'
    return doc
  }

  it('gives the element a link or narration left, as it is', () => {
    const doc = chapter()
    expect(anchorIn(doc.getElementById('spoken'), doc)).toBe(doc.getElementById('spoken'))
  })

  it('gives a range as it is, and nothing for a fraction or a chapter that is gone', () => {
    const doc = chapter()
    const range = doc.createRange()
    range.selectNodeContents(doc.body.firstChild!)
    expect(anchorIn(range, doc)).toBe(range)
    expect(anchorIn(0.5, doc)).toBeNull()
    expect(anchorIn(range, chapter())).toBeNull()
    expect(anchorIn(doc.getElementById('spoken'), chapter())).toBeNull()
  })
})

describe('finding the text on screen', () => {
  it('makes a handful of ranges however long the chapter is, as each one left slows every later text change', () => {
    const doc = document.implementation.createHTMLDocument('')
    doc.body.innerHTML = Array.from({ length: 500 }, (_, i) => `<p>word ${i}<i>more</i></p>`).join('')
    const outside = { left: -10, right: 1010, top: 0, bottom: 0, width: 1020, height: 0 }
    const rects = () => [outside] as unknown as DOMRectList
    doc.body.querySelectorAll('*').forEach((el) => {
      el.getBoundingClientRect = () => outside as DOMRect
    })
    const createRange = doc.createRange.bind(doc)
    const made = vi
      .spyOn(doc, 'createRange')
      .mockImplementation(() => Object.assign(createRange(), { getClientRects: rects, getBoundingClientRect: () => outside as DOMRect }))
    const range = getVisibleRange(doc, 0, 1000, (rect) => rect)
    expect(range.startContainer.textContent).toBe('word 0')
    expect(range.endContainer.textContent).toBe('more')
    expect(made.mock.calls.length).toBeLessThan(60)
  })
})
