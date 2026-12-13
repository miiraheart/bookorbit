import { beforeAll, describe, expect, it, vi } from 'vitest'
import { applyBionic, bionicLength, BIONIC_CLASS, removeBionic } from '../lib/bionic'

type Cfi = {
  fromRange: (range: Range) => string
  toRange: (doc: Document, parts: unknown) => Range
  parse: (cfi: string) => unknown
}

let CFI: Cfi

beforeAll(async () => {
  Object.assign(globalThis, { NodeFilter: window.NodeFilter, Node: window.Node })
  const path = '../../../../../public/assets/foliate/epubcfi.js'
  CFI = (await import(/* @vite-ignore */ path)) as Cfi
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
    expect(Array.from(p1.querySelectorAll(`b.${BIONIC_CLASS}`)).map((b) => b.textContent)).toEqual(['Rea', 'i', 'wond', 'to', 'i', 't', 'i'])
    expect(doc.getElementById('s2')!.querySelector('b')!.textContent).toBe('Él')
  })

  it('keeps French words whole: accents stay on their letter, a soft hyphen never splits a word', () => {
    const doc = new DOMParser().parseFromString('<p id="p">re\u0302ve extra\u00ADordinaire l\u2019homme</p>', 'text/html')
    applyBionic(doc)
    const p = doc.getElementById('p')!
    const heads = Array.from(p.querySelectorAll(`b.${BIONIC_CLASS}`)).map((b) => b.textContent)
    expect(heads).toEqual(['re\u0302', 'extra\u00ADo', 'l', 'ho'])
    expect(p.textContent).toBe('re\u0302ve extra\u00ADordinaire l\u2019homme')
    for (const b of p.querySelectorAll('b')) expect(b.nextSibling?.textContent?.charAt(0)).not.toMatch(/\p{M}/u)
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
