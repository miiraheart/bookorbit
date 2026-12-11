import { describe, expect, it } from 'vitest'
import { columnsThatFit, followOffset, minColumnWidth } from '../lib/follow'
import { fragmentId, lyricsLines, lyricsWindow } from '../lib/lyrics'

describe('centring maths', () => {
  const view = { viewport: 800, content: 10_000 }

  it('puts the middle of the sentence at 45 % of the view', () => {
    const offset = followOffset({ ...view, top: 3000, height: 40 }, 'middle')
    expect(3000 + 20 - offset).toBe(360)
  })

  it('puts it at a third of the view for the upper setting', () => {
    const offset = followOffset({ ...view, top: 3000, height: 60 }, 'upper')
    expect(Math.round(3000 + 30 - offset)).toBe(267)
  })

  it('cannot scroll above the chapter start or past its end', () => {
    expect(followOffset({ ...view, top: 100, height: 30 }, 'middle')).toBe(0)
    expect(followOffset({ ...view, top: 9_950, height: 30 }, 'middle')).toBe(9_200)
  })

  it('keeps the top of a sentence taller than the view in sight instead of its middle', () => {
    const offset = followOffset({ ...view, top: 4000, height: 1500 }, 'middle')
    expect(offset).toBe(4000 - 48)
    expect(offset).toBeLessThanOrEqual(4000)
  })
})

describe('columns at large text sizes', () => {
  it('drops to one column on a desktop at 72 px', () => {
    expect(columnsThatFit(1440, 72, 2)).toBe(1)
  })

  it('keeps two columns at 16 px on the same screen', () => {
    expect(columnsThatFit(1440, 16, 2)).toBe(2)
  })

  it('widens the page at 72 px so a line still holds about 25 characters', () => {
    expect(minColumnWidth(72)).toBe(900)
    expect(minColumnWidth(16)).toBe(200)
  })

  it('never asks for more than the setting, nor fewer than one', () => {
    expect(columnsThatFit(4000, 12, 3)).toBe(3)
    expect(columnsThatFit(390, 72, 2)).toBe(1)
    expect(columnsThatFit(0, 72, 2)).toBe(2)
  })
})

describe('lyrics windowing', () => {
  const lines = ['s1', 's2', 's3', 's4', 's5', 's6'].map((id) => {
    const part = { fragment: `text/ch1.xhtml#${id}`, text: `Sentence ${id}` }
    return { ...part, parts: [part] }
  })

  it('shows the one before and the two after the narrated sentence', () => {
    const view = lyricsWindow(lines, 'OEBPS/text/ch1.xhtml#s3')
    expect(view.previous.map((line) => line.text)).toEqual(['Sentence s2'])
    expect(view.current?.text).toBe('Sentence s3')
    expect(view.next.map((line) => line.text)).toEqual(['Sentence s4', 'Sentence s5'])
  })

  it('shows what exists at the edges of a chapter', () => {
    expect(lyricsWindow(lines, '#s1').previous).toEqual([])
    expect(lyricsWindow(lines, '#s6').next).toEqual([])
    expect(lyricsWindow(lines, '#s5').next.map((line) => line.text)).toEqual(['Sentence s6'])
  })

  it('shows nothing for a sentence it does not know', () => {
    expect(lyricsWindow(lines, '#zz')).toEqual({ previous: [], current: null, next: [] })
    expect(lyricsWindow(lines, null).current).toBeNull()
  })

  it('reads the sentence text from the chapter, skipping empty ones', () => {
    document.body.innerHTML = '<p><span id="a">First  one here.</span> <span id="b"> </span><span id="c">Third\n one here.</span></p>'
    expect(lyricsLines(document, ['x#a', 'x#b', 'x#c', 'x#missing']).map((line) => line.text)).toEqual(['First one here.', 'Third one here.'])
    expect(fragmentId('chap.xhtml#s%C3%A9')).toBe('sé')
  })

  it('rebuilds whole sentences when the overlay narrates word by word, never across paragraphs', () => {
    document.body.innerHTML =
      '<p><span id="w1">As</span> <span id="w2">you</span> <span id="w3">see,</span> <span id="w4">it</span> <span id="w5">rained.</span> <span id="w6">Then</span> <span id="w7">sun</span></p>' +
      '<p><span id="w8">New</span> <span id="w9">day.</span></p>'
    const words = lyricsLines(document, ['w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'w7', 'w8', 'w9'].map((id) => `c.xhtml#${id}`))
    expect(words.map((line) => line.text)).toEqual(['As you see, it rained.', 'Then sun', 'New day.'])
    const view = lyricsWindow(words, 'c.xhtml#w4')
    expect(view.current?.text).toBe('As you see, it rained.')
    expect(view.current?.fragment).toBe('c.xhtml#w1')
    expect(view.next.map((line) => line.text)).toEqual(['Then sun', 'New day.'])
  })
})
