import { afterEach, describe, expect, it } from 'vitest'
import { useReaderState } from '../useReaderState'
import { markBookAlignment } from '../../lib/book-alignment'
import { EPUB_COMFORT_DEFAULTS } from '@bookorbit/types'
import { applyComfortStyle, comfortCss } from '../../../comfort/lib/comfort-css'

function render(state: ReturnType<typeof useReaderState>, markup: string, publisherCss = '') {
  document.head.innerHTML = ''
  const publisher = document.createElement('style')
  publisher.textContent = publisherCss
  const reader = document.createElement('style')
  reader.textContent = state.generateCSS()
  document.head.append(publisher, reader)
  document.body.innerHTML = markup
  markBookAlignment(document)
}

const style = (id: string) => getComputedStyle(document.getElementById(id)!)

afterEach(() => {
  document.head.innerHTML = ''
  document.body.innerHTML = ''
  document.documentElement.removeAttribute('lang')
})

describe('reader typography on body text', () => {
  it('reaches paragraphs a book writes as plain divs', () => {
    const state = useReaderState()
    state.setLetterSpacing(0.1)
    state.setWordSpacing(0.2)
    state.setJustify(false)

    render(state, '<div class="chapter"><div id="para">Running text set as a div.</div><div id="title" style="text-align: center">Title</div></div>')

    expect(style('para').letterSpacing).toBe('1.6px')
    expect(style('para').wordSpacing).toBe('3.2px')
    expect(style('para').textAlign).toBe('start')
    expect(style('title').textAlign).toBe('center')
  })

  it('wins over a publisher class rule marked important', () => {
    const state = useReaderState()
    state.setLineHeight(2)
    state.setLetterSpacing(0.1)

    state.setFontFamily('serif')
    render(
      state,
      '<section class="body"><p id="para">Text</p></section>',
      '.body p { line-height: 1.1 !important; letter-spacing: 0 !important; font-family: Georgia !important; }',
    )

    expect(style('para').letterSpacing).toBe('1.6px')
    expect(style('para').fontFamily).toBe('serif')
    expect(style('para').lineHeight).not.toBe('1.1')
  })

  it('turns hyphenation off over a publisher rule, soft hyphens included', () => {
    const state = useReaderState()
    state.setHyphenate(false)

    const css = state.generateCSS()

    expect(css).toMatch(/hyphens: none !important;\s*-webkit-hyphens: none !important;/)
    expect(css).not.toMatch(/hyphens: none;/)
  })

  it('keeps letters of Arabic-script text joined: no letter spacing there, word spacing kept', () => {
    const state = useReaderState()
    state.setLetterSpacing(0.1)
    state.setWordSpacing(0.2)

    render(state, '<p id="latin">Latin</p><p id="arabic" lang="ar">نص</p><p id="persian" lang="fa-IR">متن</p>')

    expect(style('latin').letterSpacing).toBe('1.6px')
    expect(style('arabic').letterSpacing).not.toBe('1.6px')
    expect(style('persian').letterSpacing).not.toBe('1.6px')
    expect(style('arabic').wordSpacing).toBe('3.2px')
  })

  it('keeps Arabic inside spaced English text joined too, where it would inherit the spacing', () => {
    const state = useReaderState()
    state.setLetterSpacing(0.1)

    render(state, '<blockquote id="quote"><p id="inner" lang="ar">نص</p></blockquote><p id="para">Word <span id="word" lang="ar">نص</span></p>')

    expect(style('quote').letterSpacing).toBe('1.6px')
    expect(style('inner').letterSpacing).not.toBe('1.6px')
    expect(style('word').letterSpacing).not.toBe('1.6px')
  })
  it('sets text without hyphens under plain alignment, even with hyphenation on', () => {
    const state = useReaderState()
    state.setHyphenate(true)

    render(state, '<p id="para">Hyphen\u00ADated</p>')
    const page = { fg: '#000000', bg: '#ffffff', link: '#0066cc' }
    applyComfortStyle(
      document,
      comfortCss({ comfort: { ...EPUB_COMFORT_DEFAULTS, plainAlignment: true }, activeClass: 'x', themeHighlight: null, page }),
    )

    expect(style('para').getPropertyValue('hyphens')).toBe('none')
  })
  it('spaces paragraphs from the end, keeping a top margin the book gives a scene break', () => {
    const state = useReaderState()
    state.setParagraphSpacing(0.5)

    render(
      state,
      '<p id="first">One</p><p id="scene" class="scene">Two</p><header><p id="head">Title</p></header>',
      'p { margin: 1em 0; } p.scene { margin-top: 3em; } header p { margin-bottom: 2em; }',
    )

    expect(style('first').marginTop).toBe('0px')
    expect(style('first').marginBottom).toBe('8px')
    expect(style('scene').marginTop).toBe('48px')
    expect(style('head').marginBottom).toBe('32px')
  })
  it('leaves code and maths in their own fonts under a chosen family', () => {
    const state = useReaderState()
    state.setFontFamily('serif')

    render(
      state,
      '<p id="para">Text <code id="code">x = 1</code></p><pre id="pre">y</pre><math id="math"><mi>z</mi></math>',
      'code, pre { font-family: monospace; } math { font-family: math; }',
    )

    expect(style('para').fontFamily).toBe('serif')
    expect(style('code').fontFamily).toBe('monospace')
    expect(style('pre').fontFamily).toBe('monospace')
    expect(style('math').fontFamily).toBe('math')
  })
  it("lets a book's own no-hyphens rule stand while hyphenation is on", () => {
    const state = useReaderState()
    state.setHyphenate(true)

    render(
      state,
      '<div class="verse"><p id="verse">Line</p></div><section class="poem"><div id="poem">Verse set as a div</div></section><p id="prose">Prose</p>',
      '.verse p { hyphens: none; } .poem { hyphens: none; }',
    )

    expect(style('verse').getPropertyValue('hyphens')).toBe('none')
    expect(style('poem').getPropertyValue('hyphens')).toBe('none')
    expect(style('prose').getPropertyValue('hyphens')).toBe('auto')
  })

  it('lets a smaller spacing close a top margin every paragraph of the book shares through its class', () => {
    const state = useReaderState()
    state.setParagraphSpacing(0.25)

    render(state, '<p id="para" class="calibre1">One</p>', '.calibre1 { margin: 1em 0; }')

    expect(style('para').marginTop).toBe('0px')
    expect(style('para').marginBottom).not.toBe('16px')
  })
  it('never fakes an italic an easy-reading font does not ship', () => {
    const state = useReaderState()
    state.setFontFamily('BoComfortLexend, sans-serif')
    state.setFontStyle('italic')

    expect(state.generateCSS()).not.toContain('font-style: italic')

    state.setFontFamily('BoComfortInter, sans-serif')
    expect(state.generateCSS()).toContain('font-style: italic !important;')
  })
  it('leaves verse lines, captions and cell divs alone in a chapter whose running text is paragraphs', () => {
    const state = useReaderState()
    state.setParagraphSpacing(0.5)
    state.setLetterSpacing(0.1)

    render(state, '<p id="prose">Prose</p><div class="stanza"><div id="line">A verse line</div><div>Another</div></div>')

    expect(style('prose').marginBottom).toBe('8px')
    expect(style('line').marginBottom).not.toBe('8px')
    expect(style('line').letterSpacing).not.toBe('1.6px')
  })

  it('lets the spacing go below a class top margin, keeping only a scene break the book sets apart', () => {
    const state = useReaderState()
    state.setParagraphSpacing(0.25)

    render(
      state,
      '<p id="one" class="body">One</p><p id="two" class="body">Two</p><p id="break" class="body space">Three</p><p class="body">Four</p>',
      '.body { margin: 0.8em 0; } .space { margin-top: 3em; }',
    )

    expect(style('two').marginTop).toBe('0px')
    expect(style('break').marginTop).toBe('48px')
  })

  it('keeps Arabic letters joined where the book does not declare the language', () => {
    const state = useReaderState()
    state.setLetterSpacing(0.1)

    render(state, '<p id="latin">Latin</p><p id="arabic">نص عربي</p><p id="mongolian">ᠮᠣᠩᠭᠣᠯ</p>')

    expect(style('latin').letterSpacing).toBe('1.6px')
    expect(style('arabic').letterSpacing).not.toBe('1.6px')
    expect(style('mongolian').letterSpacing).not.toBe('1.6px')
  })
  it('keeps the larger gap in a chapter of two paragraphs', () => {
    const state = useReaderState()
    state.setParagraphSpacing(0.25)

    render(state, '<p id="first" class="a">One</p><p id="second" class="b">Two</p>', '.a { margin-top: 1em; } .b { margin-top: 3em; }')

    expect(style('first').marginTop).toBe('0px')
    expect(style('second').marginTop).toBe('48px')
  })
  it('leaves header paragraphs out when finding scene breaks', () => {
    const state = useReaderState()
    state.setParagraphSpacing(0.25)

    render(
      state,
      '<header><p>Title</p><p>Subtitle</p></header><p id="one" class="body">One</p><p id="two" class="body">Two</p>',
      'header p { margin: 0; } .body { margin-top: 0.8em; }',
    )

    expect(style('one').marginTop).toBe('0px')
    expect(style('two').marginTop).toBe('0px')
  })
  it('draws the upright style an easy-reading font falls back to, over a publisher italic body', () => {
    const state = useReaderState()
    state.setFontFamily('BoComfortLexend, sans-serif')
    state.setFontStyle('italic')

    render(state, '<p id="para">Text</p>', 'body { font-style: italic; }')

    expect(style('para').fontStyle).toBe('normal')
  })

  it('hyphenates unstyled div paragraphs when hyphenation is on, and leaves a section the book sets unhyphenated', () => {
    const state = useReaderState()
    state.setHyphenate(true)

    render(state, '<div id="plain">Running text</div><section class="poem"><div id="poem">Verse</div></section>', '.poem { hyphens: none; }')

    expect(style('plain').getPropertyValue('hyphens')).toBe('auto')
    expect(style('poem').getPropertyValue('hyphens')).toBe('none')
  })
  it('finds scene breaks among paragraphs only, whatever margins quotes have', () => {
    const state = useReaderState()
    state.setParagraphSpacing(0.25)

    render(
      state,
      '<blockquote>Q1</blockquote><blockquote>Q2</blockquote><p>One</p><p id="break" class="space">Two</p><p>Three</p>',
      'blockquote { margin-top: 4em; } p { margin-top: 1em; } .space { margin-top: 3em; }',
    )

    expect(style('break').marginTop).toBe('48px')
  })

  it('unspaces only the Arabic words of a mixed paragraph, keeping the English spaced and the text as it was', () => {
    const state = useReaderState()
    state.setLetterSpacing(0.1)

    render(state, '<p id="para">English نص English</p>')

    const para = document.getElementById('para')!
    expect(style('para').letterSpacing).toBe('1.6px')
    expect(para.textContent).toBe('English نص English')
    const joined = para.querySelector('[data-bo-joined]') as HTMLElement
    expect(joined.textContent?.trim()).toBe('نص')
    expect(getComputedStyle(joined).letterSpacing).not.toBe('1.6px')
    expect(joined.hasAttribute('data-bo-inert')).toBe(true)
  })

  it('keeps the spacing of a Latin word set inside a paragraph that starts in Arabic', () => {
    const state = useReaderState()
    state.setLetterSpacing(0.1)

    render(state, '<p id="para">\u0646\u0635 <i id="latin">English</i></p>')

    expect(getComputedStyle(document.getElementById('latin')!).letterSpacing).toBe('1.6px')
    const joined = document.getElementById('para')!.querySelector('[data-bo-joined]') as HTMLElement
    expect(joined.textContent?.trim()).toBe('\u0646\u0635')
    expect(getComputedStyle(joined).letterSpacing).not.toBe('1.6px')
  })

  it('leaves text that is not drawn as text untouched: a form field, a style sheet', () => {
    const state = useReaderState()
    state.setLetterSpacing(0.1)

    render(state, '<p>Intro</p><textarea id="field">English نص English</textarea><style id="sheet">p::after { content: "English نص" }</style>')

    const field = document.getElementById('field') as HTMLTextAreaElement
    expect(field.value).toBe('English نص English')
    expect(field.children).toHaveLength(0)
    expect(document.getElementById('sheet')!.children).toHaveLength(0)
  })

  it('never puts an HTML wrapper inside picture text, where it would not be drawn', () => {
    const state = useReaderState()
    state.setLetterSpacing(0.1)

    render(state, '<p>Intro</p><svg><text id="label">English نص English</text></svg>')

    const label = document.getElementById('label')!
    expect(label.children).toHaveLength(0)
    expect(label.textContent).toBe('English نص English')
    expect(label.hasAttribute('data-bo-joined')).toBe(true)
  })
})
