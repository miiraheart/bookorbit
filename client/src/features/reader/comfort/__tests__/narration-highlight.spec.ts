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

/** The bold style is a stroke in the text colour on the lit element, inherited by what is inside it. */
function boldStroke(id: string): boolean {
  let element: Element | null = document.getElementById(id)
  while (element) {
    const own = (element as HTMLElement).style.getPropertyValue('-webkit-text-stroke-width')
    const sheet = Array.from(document.styleSheets).some((sheet) =>
      Array.from(sheet.cssRules).some(
        (rule) =>
          rule instanceof CSSStyleRule &&
          /-webkit-text-stroke/.test(rule.cssText) &&
          !/inherit/.test(rule.style.getPropertyValue('-webkit-text-stroke')) &&
          element!.matches(rule.selectorText),
      ),
    )
    if (own || sheet) return true
    element = element.parentElement
    if (element?.tagName === 'P' || element?.tagName === 'BODY') break
  }
  return false
}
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

/** The one opaque colour in a computed value (a colour, or a shadow that carries one), as hex. */
function colourIn(value: string): string {
  const hexMatch = /#[0-9a-f]{6}\b/i.exec(value)
  if (hexMatch) return hexMatch[0].toLowerCase()
  const rgb = /rgba?\(([^)]*)\)/.exec(value)
  if (!rgb) throw new Error(`no colour in "${value}"`)
  const [r, g, b, a = 1] = rgb[1]!.split(',').map(Number)
  if (a < 1) throw new Error(`a see-through mark "${value}" proves nothing about contrast`)
  return '#' + [r, g, b].map((n) => n!.toString(16).padStart(2, '0')).join('')
}

/** The marks a style draws in WORD_BOOK: the dotted sentence line, and the word's own mark. */
function markColours(style: EpubComfortSettings['readAlongHighlightStyle']): string[] {
  const sentence = getComputedStyle(document.getElementById('s')!)
  const word = getComputedStyle(document.getElementById('w0')!)
  const own = { filled: word.boxShadow, underline: word.textDecorationColor, outline: word.outlineColor, bold: null }[style]
  return [sentence.borderBottomColor, ...(own === null ? [] : [own])].map(colourIn)
}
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
    expect(boldStroke('w0')).toBe(true)
  })

  it.each([
    { unit: 'sentence-word', strong: 'w0', otherWordBold: false, wordOutlined: true, sentenceTinted: false },
    { unit: 'sentence', strong: 's', otherWordBold: true, wordOutlined: false, sentenceTinted: false },
    { unit: 'word', strong: 'w0', otherWordBold: false, wordOutlined: true, sentenceTinted: false },
  ] as const)('draws each style for the $unit unit on the right element', ({ unit, strong, otherWordBold, wordOutlined, sentenceTinted }) => {
    const style = (id: string) => getComputedStyle(document.getElementById(id)!)
    render(WORD_BOOK, pageOf('cream', false), { readAlongHighlightStyle: 'bold', readAlongHighlightUnit: unit })
    expect(boldStroke(strong)).toBe(true)
    expect(boldStroke('w1')).toBe(otherWordBold)

    render(WORD_BOOK, pageOf('cream', false), { readAlongHighlightStyle: 'outline', readAlongHighlightUnit: unit })
    expect(style(strong).outlineStyle).toBe('solid')
    expect(style('w0').outlineStyle === 'solid').toBe(wordOutlined)

    render(WORD_BOOK, pageOf('cream', false), { readAlongHighlightStyle: 'underline', readAlongHighlightUnit: unit })
    expect(style(strong).textDecoration).toContain('underline')
    expect(lit('s')).toBe(sentenceTinted)
  })

  it('draws the bold style without changing letter widths, so the lines of the paragraph never move', () => {
    render(WORD_BOOK, pageOf('cream', false), { readAlongHighlightStyle: 'bold', readAlongHighlightUnit: 'sentence' })
    const css = comfortCss({
      comfort: { ...EPUB_COMFORT_DEFAULTS, readAlongHighlightStyle: 'bold' },
      activeClass: ACTIVE,
      themeHighlight: null,
      page: pageOf('cream', false),
    })
    expect(css).not.toMatch(/font-weight:\s*700/)
    for (const id of ['s', 'w0', 'w1']) expect(getComputedStyle(document.getElementById(id)!).fontWeight).not.toBe('700')
    expect(boldStroke('s')).toBe(true)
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
    const weight = (id: string) => Number(getComputedStyle(document.getElementById(id)!).fontWeight || 400)
    expect(boldStroke('tail')).toBe(true)
    expect(weight('head')).toBeGreaterThan(weight('tail'))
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

  it.each(themes.flatMap((theme) => [`${theme.name}:light`, `${theme.name}:dark`]))(
    'draws every highlight mark at least 3:1 from the page in %s, whatever colour was chosen',
    (key) => {
      const [name, mode] = key.split(':') as [string, 'light' | 'dark']
      const page = pageOf(name, mode === 'dark')
      for (const swatch of ['#ffd54f', '#a5d6a7', '#ce93d8']) {
        for (const style of ['filled', 'underline', 'outline', 'bold'] as const) {
          render(WORD_BOOK, page, { readAlongHighlightStyle: style, readAlongHighlightUnit: 'sentence-word', readAlongHighlightColor: swatch })
          expect(getComputedStyle(document.getElementById('s')!).borderBottomStyle, `${style} ${swatch}`).toBe('dotted')
          for (const mark of markColours(style)) expect(contrastRatio(mark, page.bg), `${style} ${swatch} ${mark}`).toBeGreaterThanOrEqual(3)
        }
      }
    },
  )

  it('draws every highlight mark at least 3:1 from the white page a book keeps when the reader leaves its colours', () => {
    for (const { value: swatch } of HIGHLIGHT_SWATCHES) {
      for (const style of ['filled', 'underline', 'outline', 'bold'] as const) {
        render(WORD_BOOK, null, { readAlongHighlightStyle: style, readAlongHighlightUnit: 'sentence-word', readAlongHighlightColor: swatch })
        for (const mark of markColours(style)) expect(contrastRatio(mark, '#ffffff'), `${style} ${swatch} ${mark}`).toBeGreaterThanOrEqual(3)
      }
    }
  })

  it.each(['word', 'sentence'] as const)(
    'draws the filled line in the highlight colour, as a shadow, on a page the reader colours (%s unit)',
    (unit) => {
      render(WORD_BOOK, pageOf('default', true), {
        readAlongHighlightStyle: 'filled',
        readAlongHighlightUnit: unit,
        readAlongHighlightColor: '#ffd54f',
      })
      const lit = getComputedStyle(document.getElementById(unit === 'word' ? 'w0' : 's')!)
      expect(lit.boxShadow).toMatch(/inset/)
      expect(colourIn(lit.boxShadow)).toBe('#ffd54f')
      expect(lit.borderBottomStyle).toBe('none')
    },
  )

  it.each([
    ['horizontal-tb', /0px -1\.28px inset/],
    ['vertical-rl', /1\.28px 0px inset/],
    ['vertical-lr', /-1\.28px 0px inset/],
  ])('draws the filled line on the block end in %s text', (writingMode, offsets) => {
    document.head.innerHTML = ''
    document.body.innerHTML = WORD_BOOK
    document.body.style.writingMode = writingMode
    applyComfortStyle(
      document,
      comfortCss({
        comfort: { ...EPUB_COMFORT_DEFAULTS, readAlongHighlightStyle: 'filled', readAlongHighlightUnit: 'word', readAlongHighlightColor: '#ffd54f' },
        activeClass: ACTIVE,
        themeHighlight: null,
        page: pageOf('default', true),
      }),
    )
    expect(getComputedStyle(document.getElementById('w0')!).boxShadow).toMatch(offsets)
    document.body.style.writingMode = ''
  })

  it('adds no border to a lit paragraph, so the page never grows as narration moves on', () => {
    render(`<p id="para" class="${ACTIVE}">You barely knew.</p><p id="next">Then</p>`, pageOf('cream', false), {
      readAlongHighlightStyle: 'filled',
      readAlongHighlightUnit: 'word',
    })
    const para = getComputedStyle(document.getElementById('para')!)
    expect(para.borderBottomStyle).toBe('none')
    expect(para.boxShadow).toMatch(/inset/)
  })

  it('keeps the chosen fill strength while marking the filled sentence', () => {
    render(WORD_BOOK, pageOf('cream', false), {
      readAlongHighlightStyle: 'filled',
      readAlongHighlightUnit: 'sentence',
      readAlongHighlightColor: '#ffd54f',
      readAlongHighlightOpacity: 0.6,
    })
    expect(getComputedStyle(document.getElementById('s')!).backgroundColor).toBe('rgba(255, 213, 79, 0.6)')
    expect(getComputedStyle(document.getElementById('s')!).boxShadow).toMatch(/inset/)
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
