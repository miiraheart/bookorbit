import { computed, ref } from 'vue'
import {
  EPUB_FONT_SIZE_MAX,
  EPUB_FONT_SIZE_MIN,
  EPUB_LETTER_SPACING_MAX,
  EPUB_LETTER_SPACING_MIN,
  EPUB_PARAGRAPH_SPACING_MAX,
  EPUB_PARAGRAPH_SPACING_MIN,
  EPUB_READER_DEFAULTS,
  EPUB_TEXT_INDENT_MAX,
  EPUB_TEXT_INDENT_MIN,
  EPUB_WORD_SPACING_MAX,
  EPUB_WORD_SPACING_MIN,
  type CustomReaderTheme,
  type EpubReaderSettings,
  type FontStyle,
  isSafeFontFamily,
} from '@bookorbit/types'
import { themes } from '../constants/themes'
import { resolveTheme } from '../../comfort/lib/custom-themes'
import { isDarkPage } from '../../comfort/lib/contrast'
import type { Theme, ThemeMode } from '../constants/themes'
import { MEDIA_OVERLAY_HIGHLIGHT_CSS_VARIABLE } from '../../media-overlay/lib/media-overlay-highlight'
import { readerFontScaleDeclarations } from '../lib/publisher-font-sizes'
import { readerTextAlignRule } from '../lib/book-alignment'
import type { FoliateRenderer } from './useFoliate'

export interface ReaderState {
  fontSize: number
  lineHeight: number
  paragraphSpacing: number
  letterSpacing: number | null
  wordSpacing: number | null
  textIndent: number | null
  fontFamily: string | null
  fontWeight: number
  fontStyle: FontStyle
  maxColumnCount: number
  gap: number
  maxInlineSize: number
  maxBlockSize: number
  justify: boolean
  hyphenate: boolean
  isDark: boolean
  themeName: string
  flow: 'paginated' | 'scrolled'
  fixedLayoutSpread: EpubReaderSettings['fixedLayoutSpread']
}

export interface ApplyReaderStateOptions {
  flow?: ReaderState['flow']
  /** Columns that still fit at the current size; never more than the setting. */
  maxColumnCount?: number
  /** A page width floor, so very large text still gets a readable line length. */
  minInlineSize?: number
  /** A page width ceiling from the reader's line length limit. */
  maxInlineSize?: number
}

/** The reader's own starting look, before any account or book setting. */
export const READER_STATE_DEFAULTS: ReaderState = {
  fontSize: 16,
  lineHeight: 1.5,
  paragraphSpacing: EPUB_READER_DEFAULTS.paragraphSpacing,
  letterSpacing: EPUB_READER_DEFAULTS.letterSpacing,
  wordSpacing: EPUB_READER_DEFAULTS.wordSpacing,
  textIndent: EPUB_READER_DEFAULTS.textIndent,
  fontFamily: null,
  fontWeight: EPUB_READER_DEFAULTS.fontWeight,
  fontStyle: EPUB_READER_DEFAULTS.fontStyle,
  maxColumnCount: 2,
  gap: 0.05,
  maxInlineSize: 720,
  maxBlockSize: 1440,
  justify: true,
  hyphenate: true,
  isDark: false,
  themeName: 'default',
  flow: 'paginated',
  fixedLayoutSpread: 'auto',
}

export function useReaderState() {
  const fontSize = ref(READER_STATE_DEFAULTS.fontSize)
  const lineHeight = ref(READER_STATE_DEFAULTS.lineHeight)
  const paragraphSpacing = ref(READER_STATE_DEFAULTS.paragraphSpacing)
  const letterSpacing = ref<number | null>(READER_STATE_DEFAULTS.letterSpacing)
  const wordSpacing = ref<number | null>(READER_STATE_DEFAULTS.wordSpacing)
  const textIndent = ref<number | null>(READER_STATE_DEFAULTS.textIndent)
  const fontFamily = ref<string | null>(READER_STATE_DEFAULTS.fontFamily)
  const fontWeight = ref(READER_STATE_DEFAULTS.fontWeight)
  const fontStyle = ref<FontStyle>(READER_STATE_DEFAULTS.fontStyle)
  const maxColumnCount = ref(READER_STATE_DEFAULTS.maxColumnCount)
  const gap = ref(READER_STATE_DEFAULTS.gap)
  const maxInlineSize = ref(READER_STATE_DEFAULTS.maxInlineSize)
  const maxBlockSize = ref(READER_STATE_DEFAULTS.maxBlockSize)
  const justify = ref(READER_STATE_DEFAULTS.justify)
  const hyphenate = ref(READER_STATE_DEFAULTS.hyphenate)
  const isDark = ref(READER_STATE_DEFAULTS.isDark)
  const themeName = ref(READER_STATE_DEFAULTS.themeName)
  const flow = ref<'paginated' | 'scrolled'>(READER_STATE_DEFAULTS.flow)
  const fixedLayoutSpread = ref<EpubReaderSettings['fixedLayoutSpread']>(READER_STATE_DEFAULTS.fixedLayoutSpread)

  const fontFaceCSS = ref('')
  const customThemes = ref<CustomReaderTheme[]>([])

  const state = computed<ReaderState>(() => ({
    fontSize: fontSize.value,
    lineHeight: lineHeight.value,
    paragraphSpacing: paragraphSpacing.value,
    letterSpacing: letterSpacing.value,
    wordSpacing: wordSpacing.value,
    textIndent: textIndent.value,
    fontFamily: fontFamily.value,
    fontWeight: fontWeight.value,
    fontStyle: fontStyle.value,
    maxColumnCount: maxColumnCount.value,
    gap: gap.value,
    maxInlineSize: maxInlineSize.value,
    maxBlockSize: maxBlockSize.value,
    justify: justify.value,
    hyphenate: hyphenate.value,
    isDark: isDark.value,
    themeName: themeName.value,
    flow: flow.value,
    fixedLayoutSpread: fixedLayoutSpread.value,
  }))

  const currentTheme = computed<Theme>(() => resolveTheme(themeName.value, customThemes.value))

  const activeMode = computed<ThemeMode>(() => {
    const theme = currentTheme.value
    return isDark.value ? theme.dark : theme.light
  })
  /** Dark by the page actually shown: a dark theme picked with the switch on light is still dark. */
  const pageIsDark = computed(() => isDarkPage(activeMode.value.bg))
  /**
   * The page colour is the reader's own whenever it is dark or not plain white, even when the
   * book keeps its own formatting: the book's typography stays, its colours follow the theme.
   */
  const forcesPageColour = computed(() => isDark.value || currentTheme.value.light.bg !== '#ffffff')

  // An id inside :not() lifts the text colours above a publisher's class rules marked important, which would
  // otherwise leave black text on a dark page. Backgrounds keep the low weight so the narration highlight wins.
  const OUTRANK_PUBLISHER = ':not(#bo-page-colour)'

  function pageColourRules(mode: ThemeMode, dark: boolean): string {
    return `
      html, body {
          color: ${mode.fg} !important;
          ${MEDIA_OVERLAY_HIGHLIGHT_CSS_VARIABLE}: color-mix(in hsl, ${mode.fg}, ${mode.bg} ${dark ? '75%' : '85%'});
      }
      html {
          background: ${mode.bg} !important;
      }
      body {
          background: none !important;
      }
      body * {
          background-color: transparent !important;
      }
      body *${OUTRANK_PUBLISHER} {
          color: inherit !important;
          border-color: currentColor !important;
      }
      a:any-link${OUTRANK_PUBLISHER} {
          color: ${mode.link} !important;
      }
      svg, img {
          background-color: transparent !important;
          ${!dark ? 'mix-blend-mode: multiply;' : ''}
      }`
  }

  /** Only the page colours, for a book that keeps its own formatting. Empty on a plain white page. */
  function generatePageColourCSS(): string {
    if (!forcesPageColour.value) return ''
    return `
      html {
          color-scheme: ${pageIsDark.value ? 'dark' : 'light'};
      }${pageColourRules(activeMode.value, pageIsDark.value)}
    `
  }

  function generateCSS(): string {
    const {
      lineHeight: lh,
      paragraphSpacing: ps,
      letterSpacing: ls,
      wordSpacing: ws,
      textIndent: ti,
      justify: j,
      hyphenate: h,
      fontSize: fs,
      fontFamily: ff,
      fontWeight: fw,
      fontStyle: fst,
    } = state.value
    const mode = activeMode.value
    const dark = pageIsDark.value
    // Force bg whenever dark mode is active OR the light theme uses a non-white background.
    // Styles are applied unconditionally (no prefers-color-scheme wrappers) so the app's
    // own light/dark toggle takes precedence over the OS-level preference. Without this,
    // iOS in Dark Mode always matches prefers-color-scheme:dark and ignores the app setting.
    const forceBg = forcesPageColour.value

    // Weight and slant are set on body alone. Descendants inherit the family so bold and
    // italic runs render from the chosen typeface, but keep their own weight and slant, so
    // a bold or italic base style does not flatten the emphasis the book marked up.
    // Both are emitted only when moved off the default, leaving untouched books as they were.
    const bodyDeclarations = [
      ff && isSafeFontFamily(ff) ? `font-family: ${ff} !important;` : '',
      fw === READER_STATE_DEFAULTS.fontWeight ? '' : `font-weight: ${fw} !important;`,
      fst === READER_STATE_DEFAULTS.fontStyle ? '' : `font-style: ${fst} !important;`,
    ].filter(Boolean)

    const inheritFamilyRule =
      ff && isSafeFontFamily(ff)
        ? `
        body * {
            font-family: inherit !important;
        }`
        : ''

    const bodyFontRule = bodyDeclarations.length
      ? `
        body {
            ${bodyDeclarations.join('\n            ')}
        }${inheritFamilyRule}`
      : ''

    const fontFaceBlock = fontFaceCSS.value
    const paragraphSpacingRule =
      ps === EPUB_PARAGRAPH_SPACING_MIN
        ? ''
        : `
      p {
          margin-block: 0 ${ps}em !important;
      }
      :is(hgroup, header) p {
          margin-block: unset !important;
      }`
    const inlineSpacingDeclarations = [
      ls === null ? '' : `letter-spacing: ${ls}em !important;`,
      ws === null ? '' : `word-spacing: ${ws}em !important;`,
    ].filter(Boolean)
    const inlineSpacingRule = inlineSpacingDeclarations.length
      ? `
      p, li, blockquote, dd {
          ${inlineSpacingDeclarations.join('\n          ')}
      }`
      : ''
    const textIndentRule =
      ti === null
        ? ''
        : `
      p {
          text-indent: ${ti}em !important;
      }
      :is(hgroup, header, figure, figcaption, blockquote, li) > p {
          text-indent: unset !important;
      }`

    return `
      ${fontFaceBlock}
      @media print {
          html {
              column-width: auto !important;
              height: auto !important;
              width: auto !important;
          }
      }
      @media screen {
          html {
              color-scheme: ${dark ? 'dark' : 'light'};
              color: ${mode.fg};
              font-size: ${fs}px;
              ${readerFontScaleDeclarations(fs).join('\n              ')}
          }${bodyFontRule}
          a:any-link {
              color: ${mode.link};
              text-decoration-color: light-dark(
                  color-mix(in srgb, currentColor 20%, transparent),
                  color-mix(in srgb, currentColor 40%, transparent));
              text-underline-offset: .1em;
          }
          a:any-link:hover {
              text-decoration-color: unset;
          }
      }
      html {
          line-height: ${lh} !important;
          hanging-punctuation: allow-end last;
          orphans: 2;
          widows: 2;
      }
      [align="left"] { text-align: left; }
      [align="right"] { text-align: right; }
      [align="center"] { text-align: center; }
      [align="justify"] { text-align: justify; }
      :is(hgroup, header) p {
          text-align: unset;
          hyphens: unset;
      }
      h1, h2, h3, h4, h5, h6, hgroup, th {
          text-wrap: balance;
      }
      pre {
          white-space: pre-wrap !important;
          tab-size: 2;
      }
      ${forceBg ? pageColourRules(mode, dark) : ''}
      p, li, blockquote, dd {
          line-height: ${lh} !important;
          hyphens: ${h ? 'auto' : 'none'};
      }
      ${readerTextAlignRule(j)}
      ${paragraphSpacingRule}
      ${inlineSpacingRule}
      ${textIndentRule}
      ::selection {
          background-color: rgba(128, 128, 128, 0.3);
      }
      ::-moz-selection {
          background-color: rgba(128, 128, 128, 0.3);
      }
    `
  }

  function applyToRenderer(renderer: FoliateRenderer, options: ApplyReaderStateOptions = {}): void {
    if (!renderer) return
    const s = state.value
    const rendererFlow = options.flow ?? s.flow
    renderer.setAttribute('max-column-count', String(Math.min(s.maxColumnCount, options.maxColumnCount ?? s.maxColumnCount)))
    renderer.setAttribute('gap', `${s.gap * 100}%`)
    renderer.setAttribute(
      'max-inline-size',
      `${Math.max(Math.min(s.maxInlineSize, options.maxInlineSize ?? Infinity), options.minInlineSize ?? 0)}px`,
    )
    renderer.setAttribute('max-block-size', `${s.maxBlockSize}px`)
    if (rendererFlow === 'paginated') {
      renderer.setAttribute('margin', '40px')
    } else {
      renderer.removeAttribute('margin')
    }
    renderer.setAttribute('flow', rendererFlow)
    if (typeof renderer.setStyles === 'function') {
      renderer.setStyles(generateCSS())
    }
  }

  function setFontSize(v: number) {
    fontSize.value = Math.max(EPUB_FONT_SIZE_MIN, Math.min(EPUB_FONT_SIZE_MAX, v))
  }
  function setLineHeight(v: number) {
    lineHeight.value = Math.max(0.8, Math.min(3, Math.round(v * 10) / 10))
  }
  function setParagraphSpacing(v: number) {
    paragraphSpacing.value = Math.max(EPUB_PARAGRAPH_SPACING_MIN, Math.min(EPUB_PARAGRAPH_SPACING_MAX, Math.round(v * 10) / 10))
  }
  function setLetterSpacing(v: number | null) {
    letterSpacing.value = clampNullable(v, EPUB_LETTER_SPACING_MIN, EPUB_LETTER_SPACING_MAX, 100)
  }
  function setWordSpacing(v: number | null) {
    wordSpacing.value = clampNullable(v, EPUB_WORD_SPACING_MIN, EPUB_WORD_SPACING_MAX, 20)
  }
  function setTextIndent(v: number | null) {
    textIndent.value = clampNullable(v, EPUB_TEXT_INDENT_MIN, EPUB_TEXT_INDENT_MAX, 4)
  }
  function setFontFamily(v: string | null) {
    fontFamily.value = v
  }
  function setFontWeight(v: number) {
    fontWeight.value = v
  }
  function setFontStyle(v: FontStyle) {
    fontStyle.value = v
  }
  function setMaxColumnCount(v: number) {
    maxColumnCount.value = Math.max(1, Math.min(10, v))
  }
  function setGap(v: number) {
    gap.value = Math.max(0, Math.min(0.5, v))
  }
  function setMaxInlineSize(v: number) {
    maxInlineSize.value = Math.max(400, Math.min(1600, v))
  }
  function setMaxBlockSize(v: number) {
    maxBlockSize.value = Math.max(600, Math.min(2400, v))
  }
  function setJustify(v: boolean) {
    justify.value = v
  }
  function setHyphenate(v: boolean) {
    hyphenate.value = v
  }
  function setIsDark(v: boolean) {
    isDark.value = v
  }
  function setThemeName(v: string) {
    themeName.value = v
  }
  function setFlow(v: 'paginated' | 'scrolled') {
    flow.value = v
  }
  function setFixedLayoutSpread(v: EpubReaderSettings['fixedLayoutSpread']) {
    fixedLayoutSpread.value = v
  }

  function setFontFaceCSS(css: string) {
    fontFaceCSS.value = css
  }
  function setCustomThemes(v: CustomReaderTheme[]) {
    customThemes.value = v
  }

  return {
    state,
    fontSize,
    lineHeight,
    paragraphSpacing,
    letterSpacing,
    wordSpacing,
    textIndent,
    fontFamily,
    fontWeight,
    fontStyle,
    maxColumnCount,
    gap,
    maxInlineSize,
    maxBlockSize,
    justify,
    hyphenate,
    isDark,
    themeName,
    flow,
    fixedLayoutSpread,
    currentTheme,
    activeMode,
    pageIsDark,
    forcesPageColour,
    generatePageColourCSS,
    themes,
    generateCSS,
    applyToRenderer,
    setFontSize,
    setLineHeight,
    setParagraphSpacing,
    setLetterSpacing,
    setWordSpacing,
    setTextIndent,
    setFontFamily,
    setFontWeight,
    setFontStyle,
    setMaxColumnCount,
    setGap,
    setMaxInlineSize,
    setMaxBlockSize,
    setJustify,
    setHyphenate,
    setIsDark,
    setThemeName,
    setFlow,
    setFixedLayoutSpread,
    setFontFaceCSS,
    customThemes,
    setCustomThemes,
  }
}

function clampNullable(value: number | null, min: number, max: number, precision: number): number | null {
  if (value === null) return null
  const finiteValue = Number.isFinite(value) ? value : min
  return Math.max(min, Math.min(max, Math.round(finiteValue * precision) / precision))
}
