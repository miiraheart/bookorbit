import { describe, expect, it, vi } from 'vitest'
import { EPUB_COMFORT_DEFAULTS } from '@bookorbit/types'
import { allBuiltInThemes } from '../../epub/constants/themes'
import { contrastRatio, rgba } from '../lib/contrast'
import { narrationHighlightCss } from '../lib/narration-highlight'
import {
  buildLyricsChapter,
  currentLineIndex,
  fragmentId,
  LYRICS_WORD_CLASS,
  lyricsHighlightCss,
  lyricsMarksWords,
  mutedLyricsColor,
  type NarratedItem,
} from '../lib/lyrics'
import { sentenceGroupHook, sentenceGroupsIn } from '../lib/lyrics-sentences'

const HREF = 'OPS/ch.xhtml'

function chapterDoc(body: string): Document {
  return new DOMParser().parseFromString(
    `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>c</title></head><body>${body}</body></html>`,
    'application/xhtml+xml',
  )
}

function word(sentence: string, index: number, text: string): string {
  return `<span id="${sentence}-w${index}" epub:type="storyteller:word-span">${text}</span>`
}

// The markup Storyteller writes: punctuation and spaces sit outside the word spans, inside the sentence span.
const STORYTELLER = chapterDoc(
  `<p><span id="CH-s3" epub:type="storyteller:sentence-span">${word('CH-s3', 0, 'You')} ${word('CH-s3', 1, 'barely')}, ${word('CH-s3', 2, 'she')} ${word('CH-s3', 3, 'said')}. </span>` +
    `<span id="CH-s4" epub:type="storyteller:sentence-span">“${word('CH-s4', 0, 'Why')}?” ${word('CH-s4', 1, 'he')} ${word('CH-s4', 2, 'asked')} - ${word('CH-s4', 3, 'twice')}!</span></p>` +
    `<p><span id="CH-s5" epub:type="storyteller:sentence-span">${word('CH-s5', 0, 'New')} ${word('CH-s5', 1, 'day')}.</span></p>`,
)

function wordItems(sentence: string, count: number): NarratedItem[] {
  return Array.from({ length: count }, (_, w) => ({ text: `${HREF}#${sentence}-w${w}`, sentence: `${HREF}#${sentence}` }))
}

const STORYTELLER_ITEMS = [...wordItems('CH-s3', 4), ...wordItems('CH-s4', 4), ...wordItems('CH-s5', 2)]

describe('sentences of a book narrated word by word that tags none', () => {
  it('groups the narrated words of each printed sentence, for the highlight to light together', () => {
    const doc = chapterDoc(`<p><span id="a">You</span> <span id="b">barely</span>. <span id="c">Then</span> <span id="d">go</span>.</p>`)
    const items = ['a', 'b', 'c', 'd'].map((id) => ({ text: `${HREF}#${id}`, sentence: null }))
    const groups = sentenceGroupsIn(doc, items)
    expect(groups.get(doc.getElementById('b')!)?.map((el) => el.id)).toEqual(['a', 'b'])
    expect(groups.get(doc.getElementById('c')!)?.map((el) => el.id)).toEqual(['c', 'd'])
  })

  it('answers the page for the chapter being narrated only, and works the groups out once per page', () => {
    const doc = chapterDoc(`<p><span id="a">You</span> <span id="b">barely</span>.</p>`)
    const items = ['a', 'b'].map((id) => ({ text: `${HREF}#${id}`, sentence: null }))
    const narrated = vi.fn<() => { sectionIndex: number; items: typeof items } | null>(() => ({ sectionIndex: 4, items }))
    const hook = sentenceGroupHook(narrated)
    expect(hook(doc.getElementById('a')!, 4)?.map((el) => el.id)).toEqual(['a', 'b'])
    expect(hook(doc.getElementById('b')!, 4)).toBe(hook(doc.getElementById('a')!, 4))
    expect(hook(doc.getElementById('a')!, 5)).toBeNull()
    narrated.mockReturnValue(null)
    expect(hook(doc.getElementById('a')!, 4)).toBeNull()
  })

  it('works the groups out again for a chapter narrated anew and for another page document', () => {
    const body = `<p><span id="a">You</span> <span id="b">barely</span> <span id="c">know</span>.</p>`
    const doc = chapterDoc(body)
    const itemsOf = (ids: string[]) => ids.map((id) => ({ text: `${HREF}#${id}`, sentence: null }))
    let items = itemsOf(['a', 'b'])
    const hook = sentenceGroupHook(() => ({ sectionIndex: 4, items }))
    expect(hook(doc.getElementById('a')!, 4)?.map((el) => el.id)).toEqual(['a', 'b'])
    items = itemsOf(['a', 'b', 'c'])
    expect(hook(doc.getElementById('a')!, 4)?.map((el) => el.id)).toEqual(['a', 'b', 'c'])
    const other = chapterDoc(body)
    const group = hook(other.getElementById('a')!, 4)!
    expect(group.map((el) => el.id)).toEqual(['a', 'b', 'c'])
    expect(group.every((el) => el.ownerDocument === other)).toBe(true)
  })

  it('keeps a printed sentence of more than 60 words whole, though the lyrics cut it into lines', () => {
    const ids = Array.from({ length: 90 }, (_, w) => `w${w}`)
    const doc = chapterDoc(`<p>${ids.map((id) => `<span id="${id}">word</span>`).join(' ')}.</p>`)
    const items = ids.map((id) => ({ text: `${HREF}#${id}`, sentence: null }))
    expect(sentenceGroupsIn(doc, items).get(doc.getElementById('w0')!)).toHaveLength(90)
    expect(buildLyricsChapter(0, HREF, doc, items).lines).toHaveLength(2)
  })

  it('groups by printed sentence when the overlay names a whole paragraph as the sentence', () => {
    const doc = chapterDoc(`<p id="p"><span id="a">You</span> <span id="b">know</span>. <span id="c">Then</span> <span id="d">go</span>.</p>`)
    const items = ['a', 'b', 'c', 'd'].map((id) => ({ text: `${HREF}#${id}`, sentence: `${HREF}#p` }))
    expect(
      sentenceGroupsIn(doc, items)
        .get(doc.getElementById('d')!)
        ?.map((el) => el.id),
    ).toEqual(['c', 'd'])
  })

  it('groups the words a partly tagged chapter leaves untagged, such as its heading', () => {
    const doc = chapterDoc(
      `<h1><span id="a">Part</span> <span id="b">one</span></h1><p><span id="s1"><span id="c">You</span> <span id="d">know</span>.</span></p>`,
    )
    const items = ['a', 'b', 'c', 'd'].map((id) => ({ text: `${HREF}#${id}`, sentence: 'ab'.includes(id) ? null : `${HREF}#s1` }))
    expect(
      sentenceGroupsIn(doc, items)
        .get(doc.getElementById('a')!)
        ?.map((el) => el.id),
    ).toEqual(['a', 'b'])
  })

  it('names no group in a book narrated sentence by sentence', () => {
    const doc = chapterDoc(`<p><span id="s1">A whole sentence narrated at once.</span> <span id="s2">Another one here.</span></p>`)
    const groups = sentenceGroupsIn(doc, [
      { text: `${HREF}#s1`, sentence: null },
      { text: `${HREF}#s2`, sentence: null },
    ])
    expect(groups.get(doc.getElementById('s1')!)).toBeUndefined()
  })
})

describe('lyrics lines from a book narrated word by word', () => {
  const chapter = buildLyricsChapter(7, HREF, STORYTELLER, STORYTELLER_ITEMS)

  it('makes one line per sentence of the book, with its punctuation exactly as printed', () => {
    expect(chapter.lines.map((line) => line.text)).toEqual(['You barely, she said.', '“Why?” he asked - twice!', 'New day.'])
    expect(chapter.sectionIndex).toBe(7)
  })

  it('starts a line where its first word is narrated', () => {
    expect(chapter.lines.map((line) => line.fragment)).toEqual([`${HREF}#CH-s3-w0`, `${HREF}#CH-s4-w0`, `${HREF}#CH-s5-w0`])
  })

  it('keeps each word as its own run, and the text between words as runs of no word', () => {
    const tokens = chapter.lines[0]!.tokens.map((token) => [token.text, token.id])
    expect(tokens).toEqual([
      ['You', 'CH-s3-w0'],
      [' ', null],
      ['barely', 'CH-s3-w1'],
      [', ', null],
      ['she', 'CH-s3-w2'],
      [' ', null],
      ['said', 'CH-s3-w3'],
      ['.', null],
    ])
    expect(chapter.lines.every((line) => line.wordLevel)).toBe(true)
  })

  it('marks where a paragraph starts', () => {
    expect(chapter.lines.map((line) => line.paragraphStart)).toEqual([true, false, true])
  })

  it('finds the line of a word or of its sentence by lookup, without reading the lines', () => {
    const lookupOnly = { ...chapter, lines: [] }
    expect(currentLineIndex(lookupOnly, `${HREF}#CH-s4-w2`, `${HREF}#CH-s4`)).toBe(1)
    expect(currentLineIndex(lookupOnly, `${HREF}#unknown`, `${HREF}#CH-s5`)).toBe(2)
    expect(currentLineIndex(lookupOnly, `${HREF}#unknown`, null)).toBeNull()
    expect(currentLineIndex(null, `${HREF}#CH-s4-w2`, null)).toBeNull()
  })

  it('skips the items of another document of the same overlay', () => {
    const other = buildLyricsChapter(7, HREF, STORYTELLER, [
      { text: 'OPS/other.xhtml#CH-s3-w0', sentence: 'OPS/other.xhtml#CH-s3' },
      ...wordItems('CH-s5', 2),
    ])
    expect(other.lines.map((line) => line.text)).toEqual(['New day.'])
  })

  it('builds a 3000 sentence chapter in one pass', () => {
    const sentences = Array.from(
      { length: 3000 },
      (_, s) => `<span id="L-s${s}">${word(`L-s${s}`, 0, 'Line')} ${word(`L-s${s}`, 1, String(s))}.</span> `,
    )
    const doc = chapterDoc(`<p>${sentences.join('')}</p>`)
    const big = buildLyricsChapter(0, HREF, doc, Array.from({ length: 3000 }, (_, s) => wordItems(`L-s${s}`, 2)).flat())
    expect(big.lines).toHaveLength(3000)
    expect(big.lines[2999]!.text).toBe('Line 2999.')
    expect(currentLineIndex(big, `${HREF}#L-s2999-w1`, null)).toBe(2999)
  })
})

describe('lyrics lines from a book narrated sentence by sentence', () => {
  const doc = chapterDoc('<p><span id="s1">Hello, “world”.</span> <span id="s2">Next  one\n here!</span></p><p><span id="s3">Last.</span></p>')
  const items = ['s1', 's2', 's3'].map((id) => ({ text: `${HREF}#${id}`, sentence: null }))
  const chapter = buildLyricsChapter(1, HREF, doc, items)

  it('makes each narrated sentence a line, as printed', () => {
    expect(chapter.lines.map((line) => line.text)).toEqual(['Hello, “world”.', 'Next one here!', 'Last.'])
    expect(chapter.lines.map((line) => line.paragraphStart)).toEqual([true, false, true])
  })

  it('does not mark single words, since the whole sentence is the narrated item', () => {
    expect(chapter.lines.every((line) => !line.wordLevel)).toBe(true)
    expect(currentLineIndex(chapter, `${HREF}#s2`, `${HREF}#s2`)).toBe(1)
  })
})

describe('lyrics lines with inline formatting', () => {
  const doc = chapterDoc(
    `<p><span id="E-s0"><em>${word('E-s0', 0, 'Never')}</em> ${word('E-s0', 1, 'un<em>believ</em>able')}, <strong>${word('E-s0', 2, 'really')}</strong>.</span></p>`,
  )
  const chapter = buildLyricsChapter(0, HREF, doc, wordItems('E-s0', 3))

  it('keeps the words, the punctuation and the italics and bold', () => {
    const line = chapter.lines[0]!
    expect(line.text).toBe('Never unbelievable, really.')
    expect(line.tokens.find((token) => token.text === 'Never')).toMatchObject({ italic: true, id: 'E-s0-w0' })
    expect(line.tokens.filter((token) => token.id === 'E-s0-w1').map((token) => [token.text, token.italic])).toEqual([
      ['un', false],
      ['believ', true],
      ['able', false],
    ])
    expect(line.tokens.find((token) => token.text === 'really')).toMatchObject({ bold: true, id: 'E-s0-w2' })
  })
})

describe('lyrics lines from a book narrated word by word with no sentence seq', () => {
  const ids = ['w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'w7', 'w8', 'w9', 'w10', 'w11', 'w12']
  const doc = chapterDoc(
    '<p><span id="w1">As</span> <span id="w2">you</span> <span id="w3">see,</span> <span id="w4">it</span> <span id="w5">rained</span>. <span id="w6">Then</span> <span id="w7">sun</span></p>' +
      '<p>“<span id="w8">New</span> <span id="w9">day</span>!” <span id="w10">he</span> <span id="w11">said</span>. <span id="w12">Yes.</span></p>',
  )
  const chapter = buildLyricsChapter(
    0,
    HREF,
    doc,
    ids.map((id) => ({ text: `${HREF}#${id}`, sentence: null })),
  )

  it('rebuilds whole sentences from the printed punctuation, inside or after the word, never across paragraphs', () => {
    expect(chapter.lines.map((line) => line.text)).toEqual(['As you see, it rained.', 'Then sun', '“New day!”', 'he said.', 'Yes.'])
    expect(chapter.lines.map((line) => line.paragraphStart)).toEqual([true, false, true, false, false])
  })

  it('starts each line at its first word and finds any word of it', () => {
    expect(chapter.lines[2]!.fragment).toBe(`${HREF}#w8`)
    expect(currentLineIndex(chapter, `${HREF}#w4`, `${HREF}#w4`)).toBe(0)
    expect(currentLineIndex(chapter, `${HREF}#w11`, null)).toBe(3)
    expect(chapter.lines[0]!.wordLevel).toBe(true)
  })
})

describe('lyrics lines of a long paragraph narrated word by word with no sentence seq', () => {
  it('reads each sentence without walking the whole paragraph again', () => {
    const words = Array.from({ length: 2000 }, (_, w) => `<span id="u${w}">w${w}</span>${w % 10 === 9 ? '.' : ''}`).join(' ')
    const doc = chapterDoc(`<p>${words}</p>`)
    const items = Array.from({ length: 2000 }, (_, w) => ({ text: `${HREF}#u${w}`, sentence: null }))
    const visits = vi.spyOn(Range.prototype, 'intersectsNode')
    const chapter = buildLyricsChapter(0, HREF, doc, items)
    expect(chapter.lines).toHaveLength(200)
    expect(chapter.lines[1]!.text).toBe('w10 w11 w12 w13 w14 w15 w16 w17 w18 w19.')
    expect(visits.mock.calls.length).toBeLessThan(20_000)
    visits.mockRestore()
  })
})

describe('fragment ids', () => {
  it('decodes the id of a text reference', () => {
    expect(fragmentId('chap.xhtml#s%C3%A9')).toBe('sé')
    expect(fragmentId('chap.xhtml')).toBeNull()
    expect(fragmentId(null)).toBeNull()
  })

  it('keeps an id with a malformed percent sequence as written instead of throwing', () => {
    expect(fragmentId('chap.xhtml#a%zz')).toBe('a%zz')
    expect(fragmentId('chap.xhtml#100%')).toBe('100%')
  })

  it('still finds the sentence of an item whose id holds a stray percent sign', () => {
    const doc = chapterDoc('<p><span id="a%zz">Hello there.</span></p>')
    const chapter = buildLyricsChapter(0, HREF, doc, [{ text: `${HREF}#a%zz`, sentence: null }])
    expect(chapter.lines.map((line) => line.text)).toEqual(['Hello there.'])
  })
})

describe('lyrics colours', () => {
  it('keeps the lines not being read at 3 to 1 or more against the page, in every theme, light and dark', () => {
    for (const theme of allBuiltInThemes) {
      for (const mode of [theme.light, theme.dark]) {
        const muted = mutedLyricsColor(mode.fg, mode.bg)
        expect(contrastRatio(muted, mode.bg), `${theme.name} ${mode.bg}`).toBeGreaterThanOrEqual(3)
        expect(muted).not.toBe(mode.fg)
      }
    }
  })

  it('marks the spoken word with the page highlight settings', () => {
    const page = { fg: '#e0e0e0', bg: '#222222', link: '#77bbee' }
    const underline = lyricsHighlightCss({
      comfort: { ...EPUB_COMFORT_DEFAULTS, readAlongHighlightColor: '#ff8800', readAlongHighlightStyle: 'underline', readAlongHighlightOpacity: 0.5 },
      themeHighlight: null,
      page,
    })
    expect(underline).toContain(`.${LYRICS_WORD_CLASS}`)
    expect(underline).toContain('text-decoration: underline #ff8800')
    const filled = lyricsHighlightCss({ comfort: { ...EPUB_COMFORT_DEFAULTS, readAlongHighlightColor: '#ff8800' }, themeHighlight: null, page })
    expect(filled).toContain(`background-color: ${rgba('#ff8800', EPUB_COMFORT_DEFAULTS.readAlongHighlightOpacity)} !important`)
  })

  it('uses the same default tint as the page, from the theme link colour, and touches only the lyrics word', () => {
    for (const theme of allBuiltInThemes) {
      for (const mode of [theme.light, theme.dark]) {
        const page = { fg: mode.fg, bg: mode.bg, link: mode.link }
        const lyrics = lyricsHighlightCss({ comfort: EPUB_COMFORT_DEFAULTS, themeHighlight: null, page })
        const onPage = narrationHighlightCss({ comfort: EPUB_COMFORT_DEFAULTS, activeClass: 'x-active', themeHighlight: null, page })
        const fill = (css: string, selector: string) => new RegExp(`${selector} \\{[^}]*background-color: (rgba\\([^)]*\\))`).exec(css)?.[1]
        expect(fill(lyrics, `body \\.${LYRICS_WORD_CLASS}`)).toBe(fill(onPage, 'body \\.x-active'))
        expect(fill(lyrics, `body \\.${LYRICS_WORD_CLASS}`)).toBeTruthy()
        for (const rule of lyrics.split('\n')) expect(rule).toContain(`.${LYRICS_WORD_CLASS}`)
      }
    }
  })

  it('marks no word when she lights whole sentences', () => {
    const comfort = { ...EPUB_COMFORT_DEFAULTS, readAlongHighlightUnit: 'sentence' as const }
    expect(lyricsMarksWords(comfort)).toBe(false)
    expect(lyricsHighlightCss({ comfort, themeHighlight: null, page: { fg: '#000000', bg: '#ffffff', link: '#0066cc' } })).toBe('')
    expect(lyricsMarksWords({ readAlongHighlightUnit: 'word' })).toBe(true)
    expect(lyricsMarksWords({ readAlongHighlightUnit: 'sentence-word' })).toBe(true)
  })
})
