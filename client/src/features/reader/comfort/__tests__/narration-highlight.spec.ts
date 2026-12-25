import { beforeEach, describe, expect, it } from 'vitest'
import { EPUB_COMFORT_DEFAULTS, type EpubComfortSettings, type ReadAlongHighlightUnit } from '@bookorbit/types'
import { injectMediaOverlayHighlightCss } from '../../media-overlay/lib/media-overlay-highlight'
import { useReaderState } from '../../epub/composables/useReaderState'
import { allBuiltInThemes as themes } from '../../epub/constants/themes'
import { comfortCss, applyComfortStyle } from '../lib/comfort-css'
import { blend, contrastRatio, readableAlpha } from '../lib/contrast'
import { HIGHLIGHT_SWATCHES } from '../lib/narration-highlight'
import { narratedElementIn } from '../lib/lyrics'

const ACTIVE = '-epub-media-overlay-active'
const CLEAR = 'rgba(0, 0, 0, 0)'
const units: ReadAlongHighlightUnit[] = ['sentence-word', 'sentence', 'word']

/** Her books: punctuation and spaces sit between the word spans, inside the sentence span. */
const WORD_BOOK = `<p id="para"><span id="s" class="bo-read-along-sentence"><span id="w0" class="${ACTIVE} bo-read-along-word">You</span> <span id="w1">barely</span>, <span id="w2"><em id="em">knew</em></span>. </span><span id="next">Then</span></p>`
const SENTENCE_BOOK = `<p><span id="s" class="${ACTIVE} bo-read-along-sentence"><span id="inner">You</span> barely <em id="em">knew</em>.</span></p>`
const OLD_PLAYER = `<p><span id="s"><span id="w0" class="${ACTIVE}"><em id="em">You</em></span> <span id="w1">barely</span></span></p>`

type Page = { fg: string; bg: string; link: string; isDark: boolean } | null

function pageOf(name: string, dark: boolean): NonNullable<Page> {
  const theme = themes.find((t) => t.name === name)!
  const mode = dark ? theme.dark : theme.light
  return { ...mode, isDark: dark }
}

function readerCss(page: Page): string {
  if (!page) return ''
  const state = useReaderState()
  const theme = themes.find((t) => [t.light, t.dark].some((m) => m.bg === page.bg))!
  state.setThemeName(theme.name)
  state.setIsDark(page.isDark)
  return state.generateCSS()
}

function render(markup: string, page: Page, comfort: Partial<EpubComfortSettings> = {}, order: 'comfort-last' | 'comfort-first' = 'comfort-last') {
  document.head.innerHTML = ''
  const reader = document.createElement('style')
  reader.textContent = readerCss(page)
  const book = document.createElement('style')
  book.textContent = `span { background-color: #ffffff; } span.${ACTIVE} { background-color: #ffff00 !important; color: #000000; }`
  document.head.append(book, reader)
  document.body.innerHTML = markup
  const css = comfortCss({ comfort: { ...EPUB_COMFORT_DEFAULTS, ...comfort }, activeClass: ACTIVE, themeHighlight: null, page })
  if (order === 'comfort-first') applyComfortStyle(document, css)
  injectMediaOverlayHighlightCss(document, ACTIVE)
  if (order === 'comfort-last') applyComfortStyle(document, css)
}

const bg = (id: string) => getComputedStyle(document.getElementById(id)!).backgroundColor
/** The fill strength a rule declares, as written (jsdom keeps only two decimals of a computed alpha). */
function declaredAlpha(css: string, selector: string): number {
  const rule = css.split('\n').find((line) => line.includes(`${selector} {`))
  return Number(/rgba\([^)]*,\s*([\d.]+)\)/.exec(rule ?? '')?.[1] ?? Number.NaN)
}
const rgbaOf = (id: string) => /rgba?\(([^)]*)\)/.exec(bg(id))![1]!.split(',').map(Number)
const alphaOf = (id: string) => Number(/rgba\([^)]*,\s*([\d.]+)\)/.exec(bg(id))?.[1] ?? 1)
const lit = (id: string) => bg(id) !== CLEAR && bg(id) !== 'rgb(255, 255, 255)' && bg(id) !== 'rgb(255, 255, 0)'

describe('narration highlight', () => {
  beforeEach(() => {
    document.head.innerHTML = ''
    document.body.innerHTML = ''
  })

  describe.each([
    ['dark default', pageOf('default', true)],
    ['cream', pageOf('cream', false)],
    ['the book keeping its own styles', null],
  ] as const)('on %s', (_label, page) => {
    it('never lets a word or its emphasis inside the lit sentence paint over the highlight', () => {
      render(WORD_BOOK, page)
      expect(lit('s')).toBe(true)
      expect(bg('w1')).toBe(CLEAR)
      expect(bg('em')).toBe(CLEAR)
      expect(lit('w0')).toBe(true)
      expect(bg('w0')).not.toBe(bg('s'))
    })

    it('never lets an italic inside the lit word cover it', () => {
      render(OLD_PLAYER, page)
      expect(lit('w0')).toBe(true)
      expect(bg('em')).toBe(CLEAR)
    })

    it('lights a sentence-narrated book whole in every unit, and nothing inside it covers it', () => {
      for (const unit of units) {
        render(SENTENCE_BOOK, page, { readAlongHighlightUnit: unit })
        expect(lit('s')).toBe(true)
        expect(bg('inner')).toBe(CLEAR)
        expect(bg('em')).toBe(CLEAR)
      }
    })
  })

  it.each([
    ['dark default', pageOf('default', true)],
    ['cream', pageOf('cream', false)],
  ] as const)('keeps everything inside the page transparent on %s, so the reader styles alone never cover a highlight', (_label, page) => {
    document.head.innerHTML = `<style>${readerCss(page)}</style>`
    injectMediaOverlayHighlightCss(document, ACTIVE)
    document.body.innerHTML = SENTENCE_BOOK
    expect(lit('s')).toBe(true)
    expect(bg('inner')).toBe(CLEAR)
    expect(bg('em')).toBe(CLEAR)
    const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(page.bg.slice(i, i + 2), 16))
    expect(getComputedStyle(document.documentElement).backgroundColor).toBe(`rgb(${r}, ${g}, ${b})`)
  })

  it('lights the sentence softly and the spoken word strongly by default', () => {
    render(WORD_BOOK, pageOf('default', true))
    expect(EPUB_COMFORT_DEFAULTS.readAlongHighlightUnit).toBe('sentence-word')
    expect(lit('s')).toBe(true)
    expect(lit('w0')).toBe(true)
    expect(bg('next')).toBe(CLEAR)
  })

  it('lights every word of a sentence the book does not tag in the sentence unit, the spoken one too', () => {
    const grouped = `<p><span id="g0" class="bo-read-along-sentence" data-bo-sentence-group="g0">You</span> <span id="g1" class="${ACTIVE} bo-read-along-sentence bo-read-along-word" data-bo-sentence-group="g0">barely</span> <span id="g2" class="bo-read-along-sentence" data-bo-sentence-group="g0">knew</span>. <span id="next">Then</span></p>`
    render(grouped, pageOf('cream', false), { readAlongHighlightUnit: 'sentence' })
    expect(lit('g0')).toBe(true)
    expect(lit('g1')).toBe(true)
    expect(bg('g1')).toBe(bg('g0'))
    expect(lit('g2')).toBe(true)
    expect(bg('next')).toBe(CLEAR)
  })

  it('lights the words of a sentence the book does not tag softly around the spoken one in the sentence and word unit', () => {
    const grouped = `<p><span id="g0" class="bo-read-along-sentence" data-bo-sentence-group="g0">You</span> <span id="g1" class="${ACTIVE} bo-read-along-sentence bo-read-along-word" data-bo-sentence-group="g0">barely</span>. <span id="next">Then</span></p>`
    render(grouped, pageOf('cream', false), { readAlongHighlightUnit: 'sentence-word' })
    expect(lit('g0')).toBe(true)
    expect(lit('g1')).toBe(true)
    expect(bg('g1')).not.toBe(bg('g0'))
    expect(bg('next')).toBe(CLEAR)
  })

  it.each(['filled', 'underline', 'outline'] as const)('lights no word on its own while the sentence is painted in one piece, %s', (style) => {
    const word = (id: string, spoken = '') =>
      `<span id="${id}" class="bo-read-along-sentence ${spoken}" data-bo-sentence-group="g0" data-bo-sentence-painted="">word</span>`
    const grouped = `<p>${word('g0')} ${word('g1', `${ACTIVE} bo-read-along-word`)}.</p>`
    const drawn = (id: string) => {
      const { backgroundColor, outlineStyle, textDecorationLine, borderBlockEndStyle } = getComputedStyle(document.getElementById(id)!)
      return [backgroundColor, outlineStyle, textDecorationLine, borderBlockEndStyle].filter((value) => value && value !== 'none' && value !== CLEAR)
    }
    render(grouped, pageOf('cream', false), { readAlongHighlightUnit: 'sentence', readAlongHighlightStyle: style })
    expect(drawn('g1')).toEqual([])
    expect(drawn('g0')).toEqual([])
    render(grouped, pageOf('cream', false), { readAlongHighlightUnit: 'sentence-word', readAlongHighlightStyle: 'filled' })
    expect(lit('g0')).toBe(false)
    expect(lit('g1')).toBe(true)
  })

  it('paints the sentence as strongly as a sentence the book tags, softly around a spoken word', () => {
    const cssIn = (unit: ReadAlongHighlightUnit) =>
      comfortCss({
        comfort: { ...EPUB_COMFORT_DEFAULTS, readAlongHighlightUnit: unit },
        activeClass: ACTIVE,
        themeHighlight: null,
        page: pageOf('cream', false),
      })
    const alphaIn = (unit: ReadAlongHighlightUnit, selector: string) => declaredAlpha(cssIn(unit), selector)
    const painted = '::highlight(bo-read-along-sentence)'
    expect(alphaIn('sentence', painted)).toBe(alphaIn('sentence', `.${ACTIVE}:not(.bo-read-along-word)`))
    expect(alphaIn('sentence-word', painted)).toBe(alphaIn('sentence-word', `.bo-read-along-sentence:not(.${ACTIVE})`))
    expect(alphaIn('sentence', painted)).toBeGreaterThan(alphaIn('sentence-word', painted))
    expect(cssIn('word')).not.toContain(painted)
  })

  it('keeps every word of a printed sentence bold in the bold style, where only the punctuation is painted', () => {
    const grouped = `<p><span id="g0" class="bo-read-along-sentence">You</span> <span id="g1" class="${ACTIVE} bo-read-along-sentence bo-read-along-word">know</span>.</p>`
    render(grouped, pageOf('cream', false), { readAlongHighlightUnit: 'sentence', readAlongHighlightStyle: 'bold' })
    expect(['g0', 'g1'].map((id) => getComputedStyle(document.getElementById(id)!).fontWeight)).toEqual(['700', '700'])
  })

  it('lights only the sentence in the sentence unit, never the word on its own', () => {
    render(WORD_BOOK, pageOf('cream', false), { readAlongHighlightUnit: 'sentence' })
    expect(lit('s')).toBe(true)
    expect(bg('w0')).toBe(CLEAR)
  })

  it('lights only the word in the word unit', () => {
    render(WORD_BOOK, pageOf('cream', false), { readAlongHighlightUnit: 'word' })
    expect(lit('w0')).toBe(true)
    expect(lit('s')).toBe(false)
  })

  it('still lights the narrated item in every unit while the player only sets the active class', () => {
    for (const unit of units) {
      render(OLD_PLAYER, pageOf('default', false), { readAlongHighlightUnit: unit })
      expect(lit('w0')).toBe(true)
    }
  })

  it('keeps the chosen style whichever style element came last (a chapter loaded during narration)', () => {
    const chosen = { readAlongHighlightColor: '#22aa88', readAlongHighlightOpacity: 0.5 }
    render(WORD_BOOK, pageOf('default', true), { ...chosen, readAlongHighlightUnit: 'word' }, 'comfort-first')
    const first = bg('w0')
    render(WORD_BOOK, pageOf('default', true), { ...chosen, readAlongHighlightUnit: 'word' }, 'comfort-last')
    expect(first).toBe('rgba(34, 170, 136, 0.5)')
    expect(bg('w0')).toBe(first)

    render(WORD_BOOK, pageOf('default', true), { readAlongHighlightStyle: 'bold', readAlongHighlightUnit: 'word' }, 'comfort-first')
    expect(bg('w0')).toBe(CLEAR)
    expect(getComputedStyle(document.getElementById('w0')!).fontWeight).toBe('700')
  })

  it.each([
    { unit: 'sentence-word', strong: 'w0', otherWordBold: false, wordOutlined: true, sentenceTinted: false },
    { unit: 'sentence', strong: 's', otherWordBold: true, wordOutlined: false, sentenceTinted: false },
    { unit: 'word', strong: 'w0', otherWordBold: false, wordOutlined: true, sentenceTinted: false },
  ] as const)('draws each style for the $unit unit on the right element', ({ unit, strong, otherWordBold, wordOutlined, sentenceTinted }) => {
    const style = (id: string) => getComputedStyle(document.getElementById(id)!)
    render(WORD_BOOK, pageOf('cream', false), { readAlongHighlightStyle: 'bold', readAlongHighlightUnit: unit })
    expect(style(strong).fontWeight).toBe('700')
    expect(style('w1').fontWeight === '700').toBe(otherWordBold)

    render(WORD_BOOK, pageOf('cream', false), { readAlongHighlightStyle: 'outline', readAlongHighlightUnit: unit })
    expect(style(strong).outlineStyle).toBe('solid')
    expect(style('w0').outlineStyle === 'solid').toBe(wordOutlined)

    render(WORD_BOOK, pageOf('cream', false), { readAlongHighlightStyle: 'underline', readAlongHighlightUnit: unit })
    expect(style(strong).textDecoration).toContain('underline')
    expect(lit('s')).toBe(sentenceTinted)
  })

  it('keeps bold word starts heavier than the rest of a word lit in bold', () => {
    render(
      `<p><span id="s" class="bo-read-along-sentence"><span id="w0" class="${ACTIVE} bo-read-along-word"><b id="head" class="bo-bionic" data-bo-inert="">won</b><span id="tail">derful</span></span></span></p>`,
      pageOf('cream', false),
      {
        readAlongHighlightStyle: 'bold',
        readAlongHighlightUnit: 'word',
      },
    )
    const weight = (id: string) => getComputedStyle(document.getElementById(id)!).fontWeight
    expect(weight('tail')).toBe('700')
    expect(Number(weight('head'))).toBeGreaterThan(700)
  })

  it('keeps text on the default highlight readable in every built-in theme', () => {
    for (const theme of themes) {
      for (const mode of [theme.light, theme.dark]) {
        const alpha = readableAlpha(mode.link, mode.fg, mode.bg, EPUB_COMFORT_DEFAULTS.readAlongHighlightOpacity)
        const floor = Math.min(4.5, contrastRatio(mode.fg, mode.bg))
        expect(contrastRatio(mode.fg, blend(mode.link, mode.bg, alpha))).toBeGreaterThanOrEqual(floor)
      }
    }
  })

  it('keeps the spoken word distinct from its sentence in every built-in theme', () => {
    for (const theme of themes) {
      for (const mode of [theme.light, theme.dark]) {
        render(WORD_BOOK, { ...mode, isDark: false })
        expect(alphaOf('w0')).toBeGreaterThan(0.02)
        expect(alphaOf('s')).toBeGreaterThan(0.02)
      }
    }
  })

  it('keeps a highlight strength the reader set, and limits only the untouched default', () => {
    const dawn = pageOf('dawnlight', false)
    render(OLD_PLAYER, dawn, { readAlongHighlightUnit: 'word' })
    expect(alphaOf('w0')).toBeLessThan(0.35)
    render(OLD_PLAYER, dawn, { readAlongHighlightUnit: 'word', readAlongHighlightOpacity: 0.6 })
    expect(alphaOf('w0')).toBe(0.6)
  })

  it('makes the default highlight on light pages clearly stronger than before', () => {
    const cream = themes.find((t) => t.name === 'cream')!.light
    const alpha = readableAlpha(cream.link, cream.fg, cream.bg, EPUB_COMFORT_DEFAULTS.readAlongHighlightOpacity)
    expect(contrastRatio(cream.bg, blend(cream.link, cream.bg, alpha))).toBeGreaterThan(1.6)
  })

  it('keeps text readable on every swatch at the default strength, the word over its sentence included', () => {
    for (const theme of themes) {
      for (const [mode, isDark] of [
        [theme.light, false],
        [theme.dark, true],
      ] as const) {
        for (const { value: swatch } of HIGHLIGHT_SWATCHES) {
          const css = comfortCss({
            comfort: { ...EPUB_COMFORT_DEFAULTS, readAlongHighlightColor: swatch },
            activeClass: ACTIVE,
            themeHighlight: null,
            page: mode,
          })
          const sentence = blend(swatch, mode.bg, declaredAlpha(css, `.bo-read-along-sentence:not(.${ACTIVE})`))
          const stacked = declaredAlpha(css, `.bo-read-along-sentence .${ACTIVE}`)
          const word = blend(swatch, sentence, Number.isNaN(stacked) ? declaredAlpha(css, `html:root body .${ACTIVE}`) : stacked)
          const floor = Math.min(4.5, contrastRatio(mode.fg, mode.bg))
          expect(contrastRatio(mode.fg, word), `${swatch} on ${theme.name} ${isDark ? 'dark' : 'light'}`).toBeGreaterThanOrEqual(floor)
        }
      }
    }
  })

  it('keeps text readable with any chosen colour at the default strength, checked on the alphas the page is given', () => {
    const steps = ['00', '33', '66', '99', 'cc', 'ff']
    const colours = steps.flatMap((r) => steps.flatMap((g) => steps.map((b) => `#${r}${g}${b}`)))
    const unreadable: string[] = []
    for (const theme of themes) {
      for (const mode of [theme.light, theme.dark]) {
        const floor = Math.min(4.5, contrastRatio(mode.fg, mode.bg))
        for (const colour of colours) {
          const css = comfortCss({
            comfort: { ...EPUB_COMFORT_DEFAULTS, readAlongHighlightColor: colour },
            activeClass: ACTIVE,
            themeHighlight: null,
            page: mode,
          })
          const sentence = blend(colour, mode.bg, declaredAlpha(css, `.bo-read-along-sentence:not(.${ACTIVE})`))
          const word = blend(colour, sentence, declaredAlpha(css, `.bo-read-along-sentence .${ACTIVE}`))
          if (contrastRatio(mode.fg, word) < floor) unreadable.push(`${colour} on ${theme.name}`)
        }
      }
    }
    expect(unreadable).toEqual([])
  })

  it('never stacks a chosen colour past its strength where the word sits in its sentence', () => {
    render(WORD_BOOK, pageOf('cream', false), { readAlongHighlightColor: '#22aa88', readAlongHighlightOpacity: 0.6 })
    const combined = 1 - (1 - alphaOf('s')) * (1 - alphaOf('w0'))
    expect(combined).toBeCloseTo(0.6, 2)
    expect(rgbaOf('w0').slice(0, 3)).toEqual([34, 170, 136])
  })

  it.each(['bold', 'underline', 'outline'] as const)('paints no fill behind the sentence in the %s style, whose strength cannot be set', (style) => {
    render(WORD_BOOK, pageOf('default', true), { readAlongHighlightStyle: style, readAlongHighlightUnit: 'sentence-word' })
    expect(bg('s')).toBe(CLEAR)
  })

  it.each(['bold', 'underline', 'outline'] as const)(
    'still marks the sentence in the %s style, with a faint dotted line instead of a fill',
    (style) => {
      const edge = (id: string) => getComputedStyle(document.getElementById(id)!).borderBottomStyle
      render(WORD_BOOK, pageOf('default', true), { readAlongHighlightStyle: style, readAlongHighlightUnit: 'sentence-word' })
      expect(edge('s')).toBe('dotted')
      expect(bg('s')).toBe(CLEAR)

      render(WORD_BOOK, pageOf('default', true), { readAlongHighlightStyle: style, readAlongHighlightUnit: 'word' })
      expect(edge('s')).not.toBe('dotted')
    },
  )

  it('draws the sentence mark on the block end, so it runs alongside vertical text too', () => {
    const css = comfortCss({
      comfort: { ...EPUB_COMFORT_DEFAULTS, readAlongHighlightStyle: 'bold' },
      activeClass: ACTIVE,
      themeHighlight: null,
      page: pageOf('default', true),
    })
    expect(css).toContain('border-block-end:')
    expect(css).not.toContain('border-bottom:')
  })

  it('keeps the sentence mark in the highlight colour on a page the reader colours', () => {
    const dark = pageOf('default', true)
    render(WORD_BOOK, dark, { readAlongHighlightStyle: 'bold', readAlongHighlightUnit: 'sentence-word', readAlongHighlightColor: '#ffd54f' })
    expect(getComputedStyle(document.getElementById('s')!).borderBottomColor).toBe('rgb(255, 213, 79)')
  })

  it("keeps a book's own line through the sentence (a strikethrough) while it is narrated", () => {
    const decoration = (id: string) => getComputedStyle(document.getElementById(id)!).textDecoration
    const struck = WORD_BOOK.replace('class="bo-read-along-sentence"', 'class="bo-read-along-sentence" style="text-decoration: line-through"')
    render(struck, pageOf('default', true), { readAlongHighlightStyle: 'bold', readAlongHighlightUnit: 'sentence-word' })
    expect(decoration('s')).toContain('line-through')
  })

  it('finds the resume sentence of a non-ASCII id written percent-encoded', () => {
    document.body.innerHTML = '<p><span id="phrase-été">Été</span></p>'
    expect(narratedElementIn(document, 'chapitre.xhtml#phrase-%C3%A9t%C3%A9')?.textContent).toBe('Été')
    expect(narratedElementIn(document, null)).toBeNull()
  })

  it('marks the resume sentence only in its own chapter, never one in another chapter with the same id', () => {
    document.body.innerHTML = '<p><span id="s1">Elsewhere</span></p>'
    expect(narratedElementIn(document, 'ch5.xhtml#s1', { docSection: 2, section: 5 })).toBeNull()
    expect(narratedElementIn(document, 'ch5.xhtml#s1', { docSection: 5, section: 5 })?.textContent).toBe('Elsewhere')
  })
})
