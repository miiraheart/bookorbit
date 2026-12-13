import { describe, expect, it } from 'vitest'

// @ts-expect-error public Foliate asset has no TypeScript declarations.
import { MediaOverlayMarks } from '../../../../../public/assets/foliate/view.js'

const ACTIVE = '-epub-media-overlay-active'

function chapter(): Document {
  return new DOMParser().parseFromString(
    `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>c</title></head><body><p>` +
      `<span id="s0" epub:type="storyteller:sentence-span"><span id="s0-w0" epub:type="storyteller:word-span">You</span> <span id="s0-w1" epub:type="storyteller:word-span">barely</span>. </span>` +
      `<span id="s1" epub:type="storyteller:sentence-span"><span id="s1-w0" epub:type="storyteller:word-span">Then</span>.</span>` +
      `<span id="p2">A whole sentence narrated at once.</span></p></body></html>`,
    'application/xhtml+xml',
  )
}

function marked(doc: Document): string[] {
  return [...doc.querySelectorAll('[class]')].filter((el) => el.className).map((el) => `${el.id}:${el.className}`)
}

describe('MediaOverlayMarks', () => {
  it('marks the word and its sentence, found from the sentence the overlay names', () => {
    const doc = chapter()
    const marks = new MediaOverlayMarks(ACTIVE)

    marks.mark(marks.begin(), doc.getElementById('s0-w1')!, doc.getElementById('s0'))

    expect(marked(doc)).toEqual(['s0:bo-read-along-sentence', `s0-w1:${ACTIVE} bo-read-along-word`])
  })

  it('finds the sentence from the sentence span around the word when the overlay names none', () => {
    const doc = chapter()
    const marks = new MediaOverlayMarks(ACTIVE)

    marks.mark(marks.begin(), doc.getElementById('s1-w0')!, null)

    expect(marked(doc)).toEqual(['s1:bo-read-along-sentence', `s1-w0:${ACTIVE} bo-read-along-word`])
  })

  it('does not take a section the overlay groups items by as the sentence', () => {
    const doc = chapter()
    const marks = new MediaOverlayMarks(ACTIVE)

    marks.mark(marks.begin(), doc.getElementById('p2')!, doc.querySelector('p'))

    expect(marked(doc)).toEqual([`p2:bo-read-along-sentence ${ACTIVE}`])
  })

  it('marks a sentence-level item as the sentence itself, without a word class', () => {
    const doc = chapter()
    const marks = new MediaOverlayMarks(ACTIVE)

    marks.mark(marks.begin(), doc.getElementById('p2')!, null)

    expect(marked(doc)).toEqual([`p2:bo-read-along-sentence ${ACTIVE}`])
  })

  it('clears the previous word and sentence on every mark', () => {
    const doc = chapter()
    const marks = new MediaOverlayMarks(ACTIVE)

    marks.mark(marks.begin(), doc.getElementById('s0-w0')!, null)
    marks.mark(marks.begin(), doc.getElementById('s0-w1')!, null)
    expect(marked(doc)).toEqual(['s0:bo-read-along-sentence', `s0-w1:${ACTIVE} bo-read-along-word`])

    marks.mark(marks.begin(), doc.getElementById('s1-w0')!, null)
    expect(marked(doc)).toEqual(['s1:bo-read-along-sentence', `s1-w0:${ACTIVE} bo-read-along-word`])
  })

  it('drops a mark that arrives after a newer one began', () => {
    const doc = chapter()
    const marks = new MediaOverlayMarks(ACTIVE)
    const older = marks.begin()
    const newer = marks.begin()

    marks.mark(newer, doc.getElementById('s1-w0')!, null)
    expect(marks.mark(older, doc.getElementById('s0-w0')!, null)).toBe(false)

    expect(marked(doc)).toEqual(['s1:bo-read-along-sentence', `s1-w0:${ACTIVE} bo-read-along-word`])
  })

  it('drops the old sentence when the current item names nothing on the page, but not for an older item', () => {
    const doc = chapter()
    const marks = new MediaOverlayMarks(ACTIVE)
    marks.mark(marks.begin(), doc.getElementById('s0-w0')!, null)
    marks.clear(true)
    const older = marks.begin()
    const current = marks.begin()

    marks.miss(older)
    expect(marked(doc)).toEqual(['s0:bo-read-along-sentence'])

    marks.miss(current)
    expect(marked(doc)).toEqual([])
  })

  it('drops a late mark after the narration stopped', () => {
    const doc = chapter()
    const marks = new MediaOverlayMarks(ACTIVE)
    const pending = marks.begin()

    marks.clear()

    expect(marks.mark(pending, doc.getElementById('s0-w0')!, null)).toBe(false)
    expect(marked(doc)).toEqual([])
  })

  it('keeps the sentence through a pause between words and clears everything on stop', () => {
    const doc = chapter()
    const marks = new MediaOverlayMarks(ACTIVE, 'playing')
    marks.mark(marks.begin(), doc.getElementById('s0-w0')!, null)

    marks.clear(true)
    expect(marked(doc)).toEqual(['s0:bo-read-along-sentence'])

    marks.mark(marks.begin(), doc.getElementById('s0-w1')!, null)
    expect(doc.documentElement.classList.contains('playing')).toBe(true)
    marks.clear()
    expect(marked(doc)).toEqual([])
    expect(doc.documentElement.classList.contains('playing')).toBe(false)
  })
})
